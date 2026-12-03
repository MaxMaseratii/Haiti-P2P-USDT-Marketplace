// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title P2PEscrowC  ("Option C". UNAUDITED. Do not use with real money before an independent audit.)
/// @notice Holds stablecoins for a P2P marketplace where the SELLER controls their own money.
///         The contract never touches gourdes. The app (operator) only relays what people sign.
///
/// Who can do what:
///  - Everyone: deposit and withdraw their own free balance (or sign a withdraw the operator sends).
///    Take back their own ad reserve at any time (unreserveSelf).
///  - Seller: signs every lock. Without the seller's signature nothing is locked for a buyer.
///    Releases to the buyer (directly or by signature). Opens a dispute before the release deadline.
///    Takes the money back alone if the buyer never said "I paid" by the pay-by time.
///  - Buyer: signs "I paid" (claim), only until the pay-by time the seller signed. After that a release deadline runs.
///  - Anyone (usually the app): after the release deadline, if nobody opened a dispute, finish()
///    sends the money to the buyer. The result is fixed by the code, not chosen by the caller.
///  - Arbiter (an independent dispute firm): decides ONLY orders in dispute (release or refund).
///    A new arbiter takes effect only ARBITER_DELAY after it is announced, so users can leave first.
///  - Operator (the app key): relays signatures and pays the gas, moves a seller's money between the
///    seller's own free balance and ad reserve, and cancels an order the buyer never claimed
///    (the money goes back to the seller). It can NEVER send money to a buyer or to itself.
contract P2PEscrowC {
    enum Status { None, Locked, Released, Refunded }

    struct Order {
        address token;
        address seller;
        address buyer;
        uint128 amount;    // what the buyer gets
        uint128 fee;       // what the platform gets
        uint64  lockedAt;
        uint64  claimedAt; // when the buyer signed "I paid" (0 = not yet)
        uint64  payBy;     // last moment the buyer may say "I paid" (signed by the seller)
        bool    disputed;
        Status  status;
    }

    // ---------- state ----------
    address public owner;
    address public operator;
    address public arbiter;
    address public pendingArbiter;
    uint64  public pendingArbiterAt;
    address public feeRecipient;
    bool    public paused;
    uint256 public immutable releaseWindow;              // seconds from "I paid" to the automatic release
    uint256 public constant ARBITER_DELAY = 30 days;

    mapping(address => mapping(address => uint256)) public available; // token => user => free balance
    mapping(address => mapping(address => uint256)) public reserved;  // token => user => held for ads
    mapping(bytes32 => Order) public orders;
    mapping(address => uint256) public nonces;   // signed withdraws
    /// Most the contract may hold of a token (0 = no limit). Keeps the risk small while the code is new.
    mapping(address => uint256) public depositCap;
    uint256 private _guard = 1;

    bytes32 public immutable DOMAIN_SEPARATOR;
    bytes32 public constant RELEASE_TYPEHASH = keccak256("Release(bytes32 orderId,uint256 deadline)");
    bytes32 public constant LOCK_TYPEHASH = keccak256(
        "Lock(bytes32 orderId,address buyer,address token,uint256 amount,uint256 fee,bool fromReserved,uint256 payBy,uint256 deadline)");
    bytes32 public constant CLAIM_TYPEHASH = keccak256("Claim(bytes32 orderId,uint256 deadline)");
    bytes32 public constant DISPUTE_TYPEHASH = keccak256("Dispute(bytes32 orderId,uint256 deadline)");
    bytes32 public constant WITHDRAW_TYPEHASH =
        keccak256("Withdraw(address token,uint256 amount,address to,uint256 maxFee,uint256 nonce,uint256 deadline)");

    // ---------- events ----------
    event Deposited(address indexed token, address indexed user, uint256 amount);
    event Withdrawn(address indexed token, address indexed user, uint256 amount);
    event WithdrawFee(address indexed token, address indexed user, uint256 fee);
    event Reserved(address indexed token, address indexed user, uint256 amount);
    event Unreserved(address indexed token, address indexed user, uint256 amount);
    event Locked(bytes32 indexed orderId, address indexed token, address seller, address buyer, uint256 amount, uint256 fee);
    event Claimed(bytes32 indexed orderId);
    event Disputed(bytes32 indexed orderId, address by);
    event Released(bytes32 indexed orderId, address by);
    event Refunded(bytes32 indexed orderId, address by);
    event RolesChanged(address operator, address feeRecipient);
    event ArbiterAnnounced(address arbiter, uint256 activeAt);
    event ArbiterChanged(address arbiter);
    event PausedSet(bool paused);
    event OwnershipTransferred(address from, address to);
    event DepositCapSet(address indexed token, uint256 cap);

    modifier onlyOwner() { require(msg.sender == owner, "not owner"); _; }
    modifier onlyOperator() { require(msg.sender == operator, "not operator"); _; }
    modifier nonReentrant() { require(_guard == 1, "reentrant"); _guard = 2; _; _guard = 1; }

    constructor(address _operator, address _arbiter, address _feeRecipient, uint256 _releaseWindow) {
        require(_operator != address(0) && _arbiter != address(0) && _feeRecipient != address(0), "zero address");
        require(_releaseWindow >= 1 hours && _releaseWindow <= 7 days, "bad window");
        owner = msg.sender;
        operator = _operator;
        arbiter = _arbiter;
        feeRecipient = _feeRecipient;
        releaseWindow = _releaseWindow;
        DOMAIN_SEPARATOR = keccak256(abi.encode(
            keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
            keccak256("P2PEscrow"), keccak256("1"), block.chainid, address(this)));
    }

    // ---------- admin ----------
    function setRoles(address _operator, address _feeRecipient) external onlyOwner {
        require(_operator != address(0) && _feeRecipient != address(0), "zero address");
        operator = _operator; feeRecipient = _feeRecipient;
        emit RolesChanged(_operator, _feeRecipient);
    }
    /// A new dispute firm is announced first and takes over only after ARBITER_DELAY.
    function announceArbiter(address a) external onlyOwner {
        require(a != address(0), "zero address");
        pendingArbiter = a;
        pendingArbiterAt = uint64(block.timestamp + ARBITER_DELAY);
        emit ArbiterAnnounced(a, pendingArbiterAt);
    }
    function activateArbiter() external {
        require(pendingArbiter != address(0) && block.timestamp >= pendingArbiterAt, "not yet");
        arbiter = pendingArbiter;
        pendingArbiter = address(0); pendingArbiterAt = 0;
        emit ArbiterChanged(arbiter);
    }
    /// Pause only stops NEW deposits, reserves and locks. Withdraw, release, finish and refund always work.
    function setPaused(bool p) external onlyOwner { paused = p; emit PausedSet(p); }
    /// Only limits NEW deposits. Money already inside is never touched by it.
    function setDepositCap(address token, uint256 cap) external onlyOwner { depositCap[token] = cap; emit DepositCapSet(token, cap); }
    function transferOwnership(address o) external onlyOwner { require(o != address(0), "zero address"); emit OwnershipTransferred(owner, o); owner = o; }

    // ---------- user balance ----------
    function deposit(address token, uint256 amount) external nonReentrant {
        require(!paused, "paused");
        require(amount > 0, "zero amount");
        uint256 before = _bal(token);
        require(depositCap[token] == 0 || before + amount <= depositCap[token], "deposit cap reached");
        _safeTransferFrom(token, msg.sender, address(this), amount);
        require(_bal(token) - before == amount, "token took a fee");
        available[token][msg.sender] += amount;
        emit Deposited(token, msg.sender, amount);
    }

    function withdraw(address token, uint256 amount) external nonReentrant {
        require(amount > 0 && available[token][msg.sender] >= amount, "not enough free balance");
        available[token][msg.sender] -= amount;
        _safeTransfer(token, msg.sender, amount);
        emit Withdrawn(token, msg.sender, amount);
    }

    function withdrawWithSig(address user, address token, uint256 amount, address to, uint256 fee,
                             uint256 maxFee, uint256 deadline, uint8 v, bytes32 r, bytes32 s)
        external nonReentrant onlyOperator
    {
        require(block.timestamp <= deadline, "signature expired");
        require(to != address(0) && user != address(0), "zero address");
        require(fee <= maxFee && fee < amount, "bad fee");
        require(available[token][user] >= amount, "not enough free balance");
        uint256 nonce = nonces[user];
        require(_signer(keccak256(abi.encode(WITHDRAW_TYPEHASH, token, amount, to, maxFee, nonce, deadline)), v, r, s) == user, "bad signature");
        nonces[user] = nonce + 1;
        available[token][user] -= amount;
        if (fee > 0) available[token][feeRecipient] += fee;
        _safeTransfer(token, to, amount - fee);
        emit Withdrawn(token, user, amount);
        emit WithdrawFee(token, user, fee);
    }

    // ---------- ad reserve (the seller's own money, kept aside for their ad) ----------
    function reserve(address user, address token, uint256 amount) external onlyOperator {
        require(!paused, "paused");
        require(available[token][user] >= amount, "not enough free balance");
        available[token][user] -= amount;
        reserved[token][user] += amount;
        emit Reserved(token, user, amount);
    }
    function unreserve(address user, address token, uint256 amount) external onlyOperator { _unreserve(user, token, amount); }
    /// The seller can always take their reserve back themselves.
    function unreserveSelf(address token, uint256 amount) external { _unreserve(msg.sender, token, amount); }
    function _unreserve(address user, address token, uint256 amount) private {
        require(reserved[token][user] >= amount, "not enough reserved");
        reserved[token][user] -= amount;
        available[token][user] += amount;
        emit Unreserved(token, user, amount);
    }

    // ---------- orders ----------
    /// The seller signs this exact order (buyer, token, amounts). Anyone may send the signature.
    function lockWithSig(bytes32 orderId, address seller, address buyer, address token, uint256 amount, uint256 fee,
                         bool fromReserved, uint256 payBy, uint256 deadline, bytes calldata sig) external {
        require(!paused, "paused");
        require(block.timestamp <= deadline, "signature expired");
        require(orders[orderId].status == Status.None, "order exists");
        require(amount > 0 && amount <= type(uint128).max && fee <= type(uint128).max, "bad amount");
        require(seller != address(0) && buyer != address(0) && seller != buyer, "bad parties");
        require(payBy > block.timestamp && payBy <= block.timestamp + 1 days, "bad pay-by time");
        require(_signerOf(keccak256(abi.encode(LOCK_TYPEHASH, orderId, buyer, token, amount, fee, fromReserved, payBy, deadline)), sig) == seller,
            "bad signature");
        uint256 total = amount + fee;
        if (fromReserved) {
            require(reserved[token][seller] >= total, "not enough reserved");
            reserved[token][seller] -= total;
        } else {
            require(available[token][seller] >= total, "not enough free balance");
            available[token][seller] -= total;
        }
        orders[orderId] = Order(token, seller, buyer, uint128(amount), uint128(fee), uint64(block.timestamp), 0, uint64(payBy), false, Status.Locked);
        emit Locked(orderId, token, seller, buyer, amount, fee);
    }

    /// The buyer says "I paid". The release deadline starts now.
    function claim(bytes32 orderId) external { _claim(orderId, msg.sender); }
    function claimWithSig(bytes32 orderId, uint256 deadline, uint8 v, bytes32 r, bytes32 s) external {
        require(block.timestamp <= deadline, "signature expired");
        _claim(orderId, _signer(keccak256(abi.encode(CLAIM_TYPEHASH, orderId, deadline)), v, r, s));
    }
    function _claim(bytes32 orderId, address who) private {
        Order storage o = orders[orderId];
        require(o.status == Status.Locked, "not locked");
        require(who == o.buyer, "not the buyer");
        require(o.claimedAt == 0, "already claimed");
        require(block.timestamp <= o.payBy, "pay time is over");
        o.claimedAt = uint64(block.timestamp);
        emit Claimed(orderId);
    }

    /// The seller (or buyer) says something is wrong, before the release deadline. Only the arbiter decides after this.
    function dispute(bytes32 orderId) external { _dispute(orderId, msg.sender); }
    function disputeWithSig(bytes32 orderId, uint256 deadline, uint8 v, bytes32 r, bytes32 s) external {
        require(block.timestamp <= deadline, "signature expired");
        _dispute(orderId, _signer(keccak256(abi.encode(DISPUTE_TYPEHASH, orderId, deadline)), v, r, s));
    }
    function _dispute(bytes32 orderId, address who) private {
        Order storage o = orders[orderId];
        require(o.status == Status.Locked, "not locked");
        require(who == o.seller || who == o.buyer, "not allowed");
        require(o.claimedAt != 0, "not claimed");
        require(!o.disputed, "already disputed");
        require(block.timestamp < o.claimedAt + releaseWindow, "too late");
        o.disputed = true;
        emit Disputed(orderId, who);
    }

    /// Seller confirms the gourdes arrived, or the arbiter decides a dispute for the buyer.
    function release(bytes32 orderId) external {
        Order storage o = orders[orderId];
        require(msg.sender == o.seller || (msg.sender == arbiter && o.disputed), "not allowed");
        _release(orderId, o, msg.sender);
    }
    function releaseWithSig(bytes32 orderId, uint256 deadline, uint8 v, bytes32 r, bytes32 s) external {
        require(block.timestamp <= deadline, "signature expired");
        Order storage o = orders[orderId];
        address signer = _signer(keccak256(abi.encode(RELEASE_TYPEHASH, orderId, deadline)), v, r, s);
        require(signer != address(0) && signer == o.seller, "bad signature");
        _release(orderId, o, signer);
    }
    /// After the deadline with no dispute, anyone can finish: the money goes to the buyer.
    function finish(bytes32 orderId) external {
        Order storage o = orders[orderId];
        require(o.status == Status.Locked, "not locked");
        require(o.claimedAt != 0 && !o.disputed, "not finishable");
        require(block.timestamp >= o.claimedAt + releaseWindow, "too early");
        _release(orderId, o, msg.sender);
    }

    /// Give the money back to the seller.
    ///  - arbiter: only an order in dispute
    ///  - operator: only if the buyer never said "I paid" (toReserved = back into the ad)
    ///  - seller: only if the buyer never said "I paid" and the pay-by time has passed
    function refund(bytes32 orderId, bool toReserved) external {
        Order storage o = orders[orderId];
        require(o.status == Status.Locked, "not locked");
        if (msg.sender == arbiter && o.disputed) {
            require(!toReserved, "arbiter refunds to free balance");
        } else if (msg.sender == operator) {
            require(o.claimedAt == 0, "buyer already claimed payment");
        } else if (msg.sender == o.seller) {
            require(o.claimedAt == 0, "buyer already claimed payment");
            require(block.timestamp > o.payBy, "too early");
            require(!toReserved, "seller refunds to free balance");
        } else {
            revert("not allowed");
        }
        o.status = Status.Refunded;
        uint256 total = uint256(o.amount) + o.fee;
        if (toReserved) reserved[o.token][o.seller] += total;
        else available[o.token][o.seller] += total;
        emit Refunded(orderId, msg.sender);
    }

    // ---------- internals ----------
    function _release(bytes32 orderId, Order storage o, address by) private {
        require(o.status == Status.Locked, "not locked");
        o.status = Status.Released;
        available[o.token][o.buyer] += o.amount;
        if (o.fee > 0) available[o.token][feeRecipient] += o.fee;
        emit Released(orderId, by);
    }

    function _signer(bytes32 structHash, uint8 v, bytes32 r, bytes32 s) private view returns (address) {
        require(uint256(s) <= 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0, "bad s");
        address a = ecrecover(keccak256(abi.encodePacked("\x19\x01", DOMAIN_SEPARATOR, structHash)), v, r, s);
        require(a != address(0), "bad signature");
        return a;
    }

    function _signerOf(bytes32 structHash, bytes calldata sig) private view returns (address) {
        require(sig.length == 65, "bad signature");
        return _signer(structHash, uint8(sig[64]), bytes32(sig[0:32]), bytes32(sig[32:64]));
    }

    function _bal(address token) private view returns (uint256) {
        (bool ok, bytes memory d) = token.staticcall(abi.encodeWithSelector(0x70a08231, address(this)));
        require(ok && d.length >= 32, "balanceOf failed");
        return abi.decode(d, (uint256));
    }
    function _safeTransfer(address token, address to, uint256 amount) private {
        (bool ok, bytes memory d) = token.call(abi.encodeWithSelector(0xa9059cbb, to, amount));
        require(ok && (d.length == 0 || abi.decode(d, (bool))), "transfer failed");
    }
    function _safeTransferFrom(address token, address from, address to, uint256 amount) private {
        (bool ok, bytes memory d) = token.call(abi.encodeWithSelector(0x23b872dd, from, to, amount));
        require(ok && (d.length == 0 || abi.decode(d, (bool))), "transferFrom failed");
    }
}

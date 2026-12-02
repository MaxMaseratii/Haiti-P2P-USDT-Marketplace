import { bad } from './errors.js';

// Two books, so the cheap diaspora price cannot climb into the street price.
// Diaspora (people sending): 133 to 136. That covers the fees and the exact dollars at the bank rate.
// Everyone else, selling on to the public: 137 to 145.
// A Commercial Seller who pays 5 USDT for the month sees the diaspora book first.
export const diasporaMin = 133;
export const diasporaMax = 136;
export const publicMin = 137;
export const publicMax = 145;

export const bandFor = (user) => (user?.book === 'DIASPORA'
  ? { name: 'DIASPORA', min: diasporaMin, max: diasporaMax }
  : { name: 'PUBLIC', min: publicMin, max: publicMax });

export const seesWholesale = (user) => !!(user && user.business_status === 'APPROVED'
  && user.business_paid_until && new Date(user.business_paid_until) > new Date());

export function checkPrice(user, price) {
  const b = bandFor(user);
  const n = Number(price);
  if (n < b.min || n > b.max) {
    const who = b.name === 'DIASPORA' ? 'A diaspora ad' : 'A public ad';
    throw bad(`${who} must be between ${b.min} and ${b.max} gourdes for 1 USDT.`, 'PRICE_BAND');
  }
}

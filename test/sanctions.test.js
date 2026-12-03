// Sanctions list readers and the name match (no database needed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseOfac, parseUn, parseUk, parseCa, matches, csvRows } from '../src/services/sanctions.js';
import { normName } from '../src/services/names.js';

test('OFAC SDN and ALT files: the name column, "LAST, First" turned around, -0- skipped', () => {
  const sdn = '36,"AEROCARIBBEAN AIRLINES",-0- ,"CUBA",-0- ,-0- \r\n12345,"CHERIZIER, Jimmy","individual","HAITI",-0- ,"a.k.a. BARBECUE"\r\n';
  assert.deepEqual(parseOfac(sdn, 1), ['AEROCARIBBEAN AIRLINES', 'Jimmy CHERIZIER']);
  const alt = '12345,999,"a.k.a.","BARBECUE, Jimmy",-0-\n';
  assert.deepEqual(parseOfac(alt, 3), ['Jimmy BARBECUE']);
});

test('UN XML: individuals with all name parts, entities, and aliases', () => {
  const xml = `<CONSOLIDATED_LIST><INDIVIDUALS><INDIVIDUAL><DATAID>1</DATAID><FIRST_NAME>JIMMY</FIRST_NAME><SECOND_NAME>CHERIZIER</SECOND_NAME><UN_LIST_TYPE>Haiti</UN_LIST_TYPE>
    <INDIVIDUAL_ALIAS><QUALITY>Good</QUALITY><ALIAS_NAME>Barbecue</ALIAS_NAME></INDIVIDUAL_ALIAS></INDIVIDUAL></INDIVIDUALS>
    <ENTITIES><ENTITY><FIRST_NAME>VIV ANSANM</FIRST_NAME><ENTITY_ALIAS><ALIAS_NAME>Living Together</ALIAS_NAME></ENTITY_ALIAS></ENTITY></ENTITIES></CONSOLIDATED_LIST>`;
  assert.deepEqual(parseUn(xml), ['JIMMY CHERIZIER', 'Barbecue', 'VIV ANSANM', 'Living Together']);
});

test('UK list CSV: finds the header row (after a date line) and joins Name 1 to Name 6', () => {
  const csv = 'Report Date: 03-Dec-2026\nLast Updated,Unique ID,Name 6,Name 1,Name 2,Name 3,Name 4,Name 5,Name type\n01/01/2026,HTI0001,CHERIZIER,Jimmy,,,,,Primary Name\n01/01/2026,HTI0002,Some Gang Company,,,,,,Primary Name\n';
  assert.deepEqual(parseUk(csv), ['Jimmy CHERIZIER', 'Some Gang Company']);
});

test('Canada XML: given + last name, entities and aliases', () => {
  const xml = '<data-set><record><Country>Haiti</Country><LastName>Cherizier</LastName><GivenName>Jimmy</GivenName><Aliases>Barbecue; Babekyou</Aliases></record><record><EntityOrShip>Gang Company SA</EntityOrShip></record></data-set>';
  assert.deepEqual(parseCa(xml), ['Jimmy Cherizier', 'Barbecue', 'Babekyou', 'Gang Company SA']);
  // the format the government publishes now: two-language tag names
  const now = '<data-set><record><Country-Pays>Haiti / Haïti</Country-Pays><LastName-NomDeFamille>Cherizier</LastName-NomDeFamille><GivenName-Prenom>Jimmy</GivenName-Prenom><Aliases-Alias>Barbecue</Aliases-Alias></record><record><EntityOrShip-EntiteOuNavire>Gang Company SA</EntityOrShip-EntiteOuNavire></record></data-set>';
  assert.deepEqual(parseCa(now), ['Jimmy Cherizier', 'Barbecue', 'Gang Company SA']);
});

test('CSV reader keeps commas and quotes inside a cell', () => {
  assert.deepEqual(csvRows('a,"b, c","say ""hi"""\n'), [['a', 'b, c', 'say "hi"']]);
});

test('match: any word order, accents ignored, a middle name does not hide a listed person; one word never matches', () => {
  const listed = [normName('CHERIZIER, Jimmy')];
  assert.ok(matches('Jimmy Chérizier', listed));
  assert.ok(matches('Cherizier Jimmy', listed));
  assert.ok(matches('Jimmy Jean Cherizier', listed));
  assert.equal(matches('Jimmy Joseph', listed), null);
  assert.equal(matches('Cherizier', listed), null, 'one word alone is not enough');
  assert.equal(matches('Jean Pierre', [normName('Pierre')]), null, 'one-word listed names are skipped');
});

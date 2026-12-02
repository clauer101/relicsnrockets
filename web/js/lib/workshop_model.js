/**
 * Workshop overview model — pure grouping of the server's workshop rows
 * (GET /api/empire/workshop) for the two-column, era-separated tile view.
 * Unit-tested in tests/test_workshop_model.test.js.
 */

/**
 * Group towers and critters by era, newest era first.
 * Every era that has at least one item in either column becomes one row, so
 * the two columns stay aligned under a shared era separator.
 * @param {{structures?: object[], critters?: object[]}} data  workshop response
 * @returns {{eraIndex:number, structures:object[], critters:object[]}[]}
 */
export function groupByEra(data) {
  const rows = new Map();
  const row = (eraIndex) => {
    if (!rows.has(eraIndex)) rows.set(eraIndex, { eraIndex, structures: [], critters: [] });
    return rows.get(eraIndex);
  };
  for (const item of data?.structures ?? []) row(item.era_index ?? 0).structures.push(item);
  for (const item of data?.critters ?? []) row(item.era_index ?? 0).critters.push(item);
  return [...rows.values()].sort((a, b) => b.eraIndex - a.eraIndex);
}

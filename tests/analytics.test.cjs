const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const elements = new Map();
const defaults = { monthFilter: 'All', supportRange: '0.5', confidenceRange: '10', maxLength: '2', clusterCount: 'auto', compareScope: 'all' };
function element(id) {
  if (!elements.has(id)) elements.set(id, {
    value: defaults[id] || '', innerHTML: '', textContent: '', style: {}, options: [],
    classList: { add() {}, remove() {} }, addEventListener() {}
  });
  return elements.get(id);
}
const context = vm.createContext({
  document: { getElementById: element }, performance, Intl, console,
  setTimeout: () => 1, clearTimeout() {},
  window: { setTimeout: callback => callback() }
});
for (const file of ['kaggle-groceries-data.js', 'central-convenience-store-data.js', 'app.js']) {
  vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context, { filename: file });
}
const run = expression => vm.runInContext(expression, context);
assert.ok(run('rows.length') > 30000);
assert.ok(run('model.rules.length') > 0);
assert.match(element('dateSpan').textContent, / to /);
run('loadCentralSample()');
assert.equal(run('transactions(rows).length'), 1800);
run('clusterBaskets()');
assert.ok(run('segmentBaskets.length') >= 2);
assert.ok(run('segmentPatterns.length') >= 2);
assert.match(element('evaluationBody').innerHTML, /recommended/);
assert.match(element('clusterQuality').innerHTML, /sum of squares/);
assert.ok(run("basketFeatures(rows).features.includes('customer purchase frequency')"));
const cleaned = run(`parseCsv('transaction_id,item,quantity,unit_price,date,status\\nA,Milk,1,20,2025-01-01,Completed\\nA,Milk,1,20,2025-01-01,Completed\\nB,Bread,0,10,2025-01-02,Completed\\nC,Tea,1,10,2025-01-02,Returned\\n ,Coffee,1,10,2025-01-02,Completed')`);
assert.equal(cleaned.length, 1);
assert.equal(run('cleaningSummary.removed'), 3);
assert.equal(run('cleaningSummary.duplicates'), 1);
assert.ok(Number.isNaN(run("dateNumber('2025-02-30')")));
assert.equal(run("toMonth('21-07-2015')"), '2015-07');
assert.equal(run("toMonth('6/25/2025')"), '2025-06');
assert.equal(run('fitKMeans([[1],[1],[1]], 2)'), null);
console.log('Analytics tests passed.');

/* BasketIQ: dependency-free FP-Growth market-basket analyzer. */
const KAGGLE_URL = 'https://www.kaggle.com/datasets/heeraldedhia/groceries-dataset';
let rows = [];
let source = { label: 'Kaggle Groceries dataset — Heeral Dedhia', url: KAGGLE_URL };
let model = null;
let isTraining = false;
let segmentBaskets = null;
let cleaningSummary = { removed: 0, duplicates: 0 };

const $ = id => document.getElementById(id);
const escapeHtml = value => String(value).replace(/[&<>'"]/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', "'":'&#39;', '"':'&quot;' }[char]));
const percent = value => `${Number((value * 100).toFixed(value * 100 < 10 ? 1 : 0))}%`;
const unique = values => [...new Set(values.filter(Boolean))].sort();
const monthFormatter = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric' });

function showToast(message) {
  const toast = $('toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove('show'), 3600);
}

function cleanKey(value) { return String(value).trim().toLowerCase().replace(/[ _-]/g, ''); }
function toMonth(value) {
  const text = String(value || '').trim();
  const iso = text.match(/^(\d{4})[-/](\d{1,2})/);
  if (iso) return `${iso[1]}-${iso[2].padStart(2, '0')}`;
  const dayFirst = text.match(/^\d{1,2}[-/](\d{1,2})[-/](\d{4})$/);
  if (dayFirst) return `${dayFirst[2]}-${dayFirst[1].padStart(2, '0')}`;
  return 'Unspecified';
}
function monthLabel(month) {
  if (month === 'Unspecified') return 'Unspecified month';
  const [year, number] = month.split('-');
  return monthFormatter.format(new Date(Number(year), Number(number) - 1, 1));
}

function makeKaggleRows(rawRows) {
  return rawRows.map(([member, date, item]) => ({
    transaction_id: `${member}-${date}`,
    member: String(member),
    customer_id: String(member),
    date: String(date),
    month: toMonth(date),
    item: String(item).trim(), quantity: 1, unit_price: null
  })).filter(row => row.transaction_id && row.item);
}

function csvLines(text) {
  const lines = text.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
  if (lines.length < 2) throw new Error('The file needs a header row and at least one product row.');
  const split = line => {
    const output = []; let cell = ''; let quoted = false;
    for (let index = 0; index < line.length; index += 1) {
      const char = line[index];
      if (char === '"') {
        if (quoted && line[index + 1] === '"') { cell += '"'; index += 1; } else quoted = !quoted;
      } else if (char === ',' && !quoted) { output.push(cell.trim()); cell = ''; } else cell += char;
    }
    output.push(cell.trim());
    return output;
  };
  return { headers: split(lines[0]), records: lines.slice(1).map(split) };
}

function parseCsv(text) {
  const parsed = csvLines(text);
  const headers = parsed.headers.map(cleanKey);
  const find = names => headers.findIndex(header => names.includes(header));
  const transactionId = find(['transactionid', 'transaction', 'receiptid', 'receipt', 'orderid']);
  const item = find(['item', 'product', 'productname', 'itemname']);
  const date = find(['date', 'purchasedate']);
  const member = find(['membernumber', 'memberid', 'member']);
  const customer = find(['customerid', 'customer', 'userid', 'shopperid']);
  const quantity = find(['quantity', 'qty', 'units']);
  const price = find(['unitprice', 'unitpricephp', 'price', 'unitcost', 'pricephp']);
  const status = find(['status', 'orderstatus', 'transactionstatus']);
  const kaggleItem = find(['itemdescription']);
  if (member >= 0 && date >= 0 && kaggleItem >= 0) return makeKaggleRows(parsed.records.map(cells => [cells[member], cells[date], cells[kaggleItem]]));
  if (transactionId < 0 || item < 0) throw new Error('Use transaction_id and item, or the Kaggle columns Member_number, Date, and itemDescription.');
  const raw = parsed.records.map(cells => ({
    transaction_id: cells[transactionId], item: cells[item], date: date >= 0 ? cells[date] : 'Unspecified',
    month: date >= 0 ? toMonth(cells[date]) : 'Unspecified', customer_id: customer >= 0 ? cells[customer] : '',
    quantity: quantity >= 0 && cells[quantity] !== '' ? Number(cells[quantity]) : 1,
    unit_price: price >= 0 && cells[price] !== '' ? Number(cells[price]) : null,
    status: status >= 0 ? cells[status] : ''
  }));
  const seen = new Set(), valid = []; let removed = 0, duplicates = 0;
  raw.forEach(row => {
    const state = String(row.status).trim().toLowerCase();
    if (!row.transaction_id || !row.item || ['cancelled','canceled','returned','refunded','void'].includes(state) || !Number.isFinite(row.quantity) || row.quantity <= 0 || (row.unit_price !== null && (!Number.isFinite(row.unit_price) || row.unit_price <= 0))) { removed += 1; return; }
    row.transaction_id = String(row.transaction_id).trim(); row.item = String(row.item).trim();
    const key = [row.transaction_id,row.item,row.quantity,row.unit_price,row.date].join('|');
    if (seen.has(key)) { duplicates += 1; return; }
    seen.add(key); valid.push(row);
  });
  cleaningSummary = { removed, duplicates };
  if (!valid.length) throw new Error('No valid transaction rows remain. Check IDs, product names, status, quantity, and price.');
  return valid;
}

function populateFilters() {
  const filter = $('monthFilter'); const chosen = filter.value;
  filter.innerHTML = '<option value="All">All months</option>' + unique(rows.map(row => row.month)).map(month => `<option value="${escapeHtml(month)}">${escapeHtml(monthLabel(month))}</option>`).join('');
  if ([...filter.options].some(option => option.value === chosen)) filter.value = chosen;
}
function filteredRows() { const selected = $('monthFilter').value; return rows.filter(row => selected === 'All' || row.month === selected); }
function transactions(records) {
  const baskets = new Map();
  records.forEach(row => { if (!baskets.has(row.transaction_id)) baskets.set(row.transaction_id, new Set()); baskets.get(row.transaction_id).add(row.item); });
  return [...baskets.values()].map(basket => [...basket]);
}
function itemCounts(baskets) {
  const counts = new Map(); baskets.forEach(basket => basket.forEach(item => counts.set(item, (counts.get(item) || 0) + 1)));
  return [...counts.entries()].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]));
}
function filterSignature() { return $('monthFilter').value; }
function setScope() { const selected = $('monthFilter').value; $('scopeText').textContent = selected === 'All' ? 'All shopping months' : monthLabel(selected); }
function renderSource() {
  const target = $('dataSource');
  if (source.url) target.innerHTML = `<a href="${escapeHtml(source.url)}" target="_blank" rel="noreferrer">${escapeHtml(source.label)} ↗</a>`;
  else target.textContent = source.label;
}
function renderBars(element, pairs, mode = 'count') {
  if (!pairs.length) { element.classList.add('empty-chart'); element.innerHTML = '<p>No records match this selection.</p>'; return; }
  element.classList.remove('empty-chart'); const maximum = Math.max(...pairs.map(([, value]) => value));
  element.innerHTML = pairs.slice(0, 6).map(([name, value]) => `<div class="bar-row"><span class="bar-label" title="${escapeHtml(name)}">${escapeHtml(name)}</span><div class="bar-track"><div class="bar-fill" style="width:${Math.max(4, value / maximum * 100)}%"></div></div><strong class="bar-value">${mode === 'support' ? percent(value) : value}</strong></div>`).join('');
}
function renderOverview() {
  const data = filteredRows(), baskets = transactions(data), average = baskets.length ? baskets.reduce((sum, basket) => sum + basket.length, 0) / baskets.length : 0;
  $('kpiTransactions').textContent = baskets.length.toLocaleString(); $('kpiBasketSize').textContent = average.toFixed(1); $('recordCount').textContent = `${rows.length.toLocaleString()} product rows`;
  renderSource(); renderBars($('productsChart'), itemCounts(baskets)); setScope();
  $('rowDefinition').textContent = source.url ? 'One product row; built-in baskets group products by customer member + date (customer-day).' : 'One product row; baskets group rows sharing transaction_id.';
  $('featureDescription').textContent = 'FP-Growth mines unique product names per basket. K-Means uses standardized basket size, spend when prices are present, and recency when dates are present.';
  if (model && model.signature !== filterSignature()) clearModel('The month filter changed — run FP-Growth to refresh its patterns.');
}

// Weighted FP-tree implementation: conditional paths retain their counts, avoiding candidate generation.
class FPNode { constructor(item, parent) { this.item = item; this.parent = parent; this.count = 0; this.children = new Map(); this.link = null; } }
function weightedRecords(records) { return records.map(record => Array.isArray(record) ? { items: [...new Set(record)], count: 1 } : record).filter(record => record.items?.length && record.count > 0); }
function buildTree(records, minimumCount) {
  const normalized = weightedRecords(records), totals = new Map();
  normalized.forEach(record => record.items.forEach(item => totals.set(item, (totals.get(item) || 0) + record.count)));
  const frequent = new Map([...totals].filter(([, count]) => count >= minimumCount)); if (!frequent.size) return null;
  const root = new FPNode(null, null), headers = new Map([...frequent.keys()].map(item => [item, { count: frequent.get(item), head: null, tail: null }]));
  normalized.forEach(record => {
    const ordered = [...new Set(record.items)].filter(item => frequent.has(item)).sort((left, right) => frequent.get(right) - frequent.get(left) || left.localeCompare(right));
    let current = root;
    ordered.forEach(item => {
      if (!current.children.has(item)) { const child = new FPNode(item, current); current.children.set(item, child); const header = headers.get(item); if (header.tail) header.tail.link = child; else header.head = child; header.tail = child; }
      current = current.children.get(item); current.count += record.count;
    });
  });
  return { root, headers };
}
function conditionalPatterns(header) {
  const paths = []; let node = header.head;
  while (node) { const items = []; let current = node.parent; while (current && current.item) { items.unshift(current.item); current = current.parent; } if (items.length) paths.push({ items, count: node.count }); node = node.link; }
  return paths;
}
function mineTree(tree, minimumCount, suffix = [], output = [], maximumLength = 2) {
  [...tree.headers.entries()].sort((left, right) => left[1].count - right[1].count || left[0].localeCompare(right[0])).forEach(([item, header]) => {
    const items = [item, ...suffix].sort(); output.push({ items, count: header.count });
    if (items.length < maximumLength) { const conditional = buildTree(conditionalPatterns(header), minimumCount); if (conditional) mineTree(conditional, minimumCount, items, output, maximumLength); }
  });
  return output;
}
function subsets(items) { const result = []; for (let mask = 1; mask < (1 << items.length) - 1; mask += 1) { const subset = []; for (let index = 0; index < items.length; index += 1) if (mask & (1 << index)) subset.push(items[index]); result.push(subset); } return result; }
function setKey(items) { return [...items].sort().join('|||'); }

function mineApriori(baskets, minimumCount, maximumLength) {
  const result = new Map();
  let level = itemCounts(baskets).filter(([, count]) => count >= minimumCount).map(([item]) => [item]);
  for (let size = 1; level.length && size <= maximumLength; size += 1) {
    const levelCounts = new Map(level.map(items => [setKey(items), 0]));
    baskets.forEach(basket => level.forEach(items => { if (items.every(item => basket.includes(item))) levelCounts.set(setKey(items), levelCounts.get(setKey(items)) + 1); }));
    levelCounts.forEach((count, key) => { if (count >= minimumCount) result.set(key, count); });
    if (size === maximumLength) break;
    const frequent = level.filter(items => levelCounts.get(setKey(items)) >= minimumCount), candidates = new Map();
    for (let i = 0; i < frequent.length; i += 1) for (let j = i + 1; j < frequent.length; j += 1) {
      const joined = [...new Set([...frequent[i], ...frequent[j]])].sort();
      if (joined.length !== size + 1) continue;
      if (subsets(joined).filter(part => part.length === size).every(part => levelCounts.get(setKey(part)) >= minimumCount)) candidates.set(setKey(joined), joined);
    }
    level = [...candidates.values()];
  }
  return result;
}
function clusterBaskets() {
  const button = $('clusterButton'), baskets = transactions(filteredRows());
  if (baskets.length < 6) { showToast('At least six baskets are needed to form useful segments.'); return; }
  button.disabled = true; button.textContent = 'Running K-Means…';
  window.setTimeout(() => {
    try {
      const k = Number($('clusterCount').value), details = new Map();
      filteredRows().forEach(row => { if (!details.has(row.transaction_id)) details.set(row.transaction_id, { spend: 0, hasPrice: true, date: row.date }); const detail = details.get(row.transaction_id); if (row.unit_price === null || !Number.isFinite(row.unit_price)) detail.hasPrice = false; else detail.spend += row.quantity * row.unit_price; });
      const basketDetails = [...details.values()], dateValues = basketDetails.map(detail => Date.parse(detail.date)).filter(Number.isFinite);
      const latest = dateValues.length ? Math.max(...dateValues) : NaN;
      const rawVectors = baskets.map((basket, index) => { const detail = basketDetails[index]; return [basket.length, detail.hasPrice ? detail.spend : null, Number.isFinite(latest) && Number.isFinite(Date.parse(detail.date)) ? (latest - Date.parse(detail.date)) / 86400000 : null]; });
      const names = ['basket size', 'total spend', 'recency'];
      const featureIndexes = [0,1,2].filter(feature => rawVectors.some(vector => vector[feature] !== null) && new Set(rawVectors.map(vector => vector[feature]).filter(value => value !== null)).size > 1);
      const features = featureIndexes.map(feature => names[feature]);
      const vectors = rawVectors.map(vector => featureIndexes.map(feature => { const values = rawVectors.map(row => row[feature]).filter(value => value !== null), mean = values.reduce((a,b)=>a+b,0)/values.length, sd = Math.sqrt(values.reduce((sum,value)=>sum+(value-mean)**2,0)/values.length)||1; return vector[feature] === null ? 0 : (vector[feature]-mean)/sd; }));
      const distance = (left, right) => left.reduce((sum, value, index) => sum + (value - right[index]) ** 2, 0);
      const centers = [vectors[0].slice()];
      while (centers.length < k) {
        let farthest = 0, farthestDistance = -1;
        vectors.forEach((vector, index) => { const nearest = Math.min(...centers.map(center => distance(vector, center))); if (nearest > farthestDistance) { farthest = index; farthestDistance = nearest; } });
        centers.push(vectors[farthest].slice());
      }
      let assignments = new Array(vectors.length).fill(-1);
      for (let iteration = 0; iteration < 12; iteration += 1) {
        let changed = false;
        vectors.forEach((vector, index) => { let best = 0, bestDistance = Infinity; centers.forEach((center, cluster) => { const value = distance(vector, center); if (value < bestDistance) { best = cluster; bestDistance = value; } }); if (assignments[index] !== best) { assignments[index] = best; changed = true; } });
        const sums = centers.map(() => new Array(features.length).fill(0)), sizes = centers.map(() => 0);
        vectors.forEach((vector, index) => { sizes[assignments[index]] += 1; vector.forEach((value, feature) => { sums[assignments[index]][feature] += value; }); });
        centers.forEach((center, cluster) => { if (sizes[cluster]) centers[cluster] = center.map((_, feature) => sums[cluster][feature] / sizes[cluster]); });
        if (!changed) break;
      }
      const minimumCount = Math.max(2, Math.ceil(baskets.length * Number($('supportRange').value) / 100)), confidenceMin = Number($('confidenceRange').value) / 100;
      const groups = centers.map((_, cluster) => baskets.filter((_, index) => assignments[index] === cluster));
      segmentBaskets = groups;
      let sse = 0; vectors.forEach((vector, index) => { sse += distance(vector, centers[assignments[index]]); });
      renderBars($('clusterSizeChart'), groups.map((group, index) => [`Segment ${index + 1}`, group.length]));
      $('clusterQuality').innerHTML = `<div class="check-icon">✓</div><p>Within-cluster sum of squares: <b>${sse.toFixed(1)}</b> across ${baskets.length.toLocaleString()} basket records using standardized ${features.join(', ')} features. Lower values mean baskets sit closer to their segment centers. Product presence is used only to describe clusters and mine rules.</p>`;
      $('clusterBody').innerHTML = groups.map((group, index) => {
        const singles = itemCounts(group), tree = buildTree(group, minimumCount), all = tree ? mineTree(tree, minimumCount, [], [], 2) : [], pairs = all.filter(set => set.items.length === 2);
        const rules = pairs.map(pair => { const left = singles.find(item => item[0] === pair.items[0])?.[1] || 0, right = singles.find(item => item[0] === pair.items[1])?.[1] || 0; const confidence = pair.count / left, reverse = pair.count / right; return [{ from: pair.items[0], to: pair.items[1], count: pair.count, confidence, lift: confidence / (right / group.length) }, { from: pair.items[1], to: pair.items[0], count: pair.count, confidence: reverse, lift: reverse / (left / group.length) }]; }).flat().filter(rule => rule.confidence >= confidenceMin).sort((a,b) => b.lift-a.lift || b.confidence-a.confidence)[0];
        const top = singles.slice(0, 4).map(([item]) => escapeHtml(item)).join(', ') || 'No frequent products';
        const ruleText = rules ? `${escapeHtml(rules.from)} → ${escapeHtml(rules.to)}` : 'No rule meets thresholds';
        const metrics = rules ? `${percent(rules.count / group.length)} / ${percent(rules.confidence)} / ${rules.lift.toFixed(2)}×` : '—';
        return `<tr><td>Segment ${index + 1}</td><td>${group.length.toLocaleString()}</td><td>${percent(group.length / baskets.length)}</td><td>${top}</td><td>${ruleText}</td><td>${metrics}</td></tr>`;
      }).join('');
      $('clusterNote').textContent = `K-Means grouped ${baskets.length.toLocaleString()} baskets with K=${k} and up to 12 centroid updates. Standardized basket features: ${features.join(', ')}. Segment rules show support / confidence / lift; minimum count is ${minimumCount} per segment. Results describe baskets, not customer traits.`;
      const selector = $('compareScope'); selector.innerHTML = '<option value="all">All filtered baskets</option>' + groups.map((_, index) => `<option value="${index}">Segment ${index + 1}</option>`).join('');
    } catch (error) { showToast(`Clustering error: ${error.message}`); }
    finally { button.disabled = false; button.textContent = 'Run K-Means'; }
  }, 20);
}
function compareAlgorithms() {
  const scope = $('compareScope').value;
  const baskets = scope === 'all' || !segmentBaskets ? transactions(filteredRows()) : (segmentBaskets[Number(scope)] || []);
  if (baskets.length < 2) { showToast('At least two baskets are needed to compare.'); return; }
  const button = $('compareButton'); button.disabled = true; button.textContent = 'Comparing…';
  window.setTimeout(() => {
    try {
      const minimumCount = Math.ceil(baskets.length * Number($('supportRange').value) / 100), maximumLength = Number($('maxLength').value);
      const startA = performance.now(), apriori = mineApriori(baskets, minimumCount, maximumLength), aMs = performance.now() - startA;
      const startF = performance.now(), tree = buildTree(baskets, minimumCount), fp = new Map((tree ? mineTree(tree, minimumCount, [], [], maximumLength) : []).map(set => [setKey(set.items), set.count])), fMs = performance.now() - startF;
      // Compare the complete frequent-itemset output from both miners, including singletons.
      const a = new Set(apriori.keys()), f = new Set(fp.keys());
      const union = new Set([...a, ...f]).size, agreement = union ? [...a].filter(key => f.has(key)).length / union : 1;
      const shared = [...a].filter(key => f.has(key)).length;
      $('comparisonBody').innerHTML = `<tr><td>Apriori</td><td>${a.size.toLocaleString()}</td><td>${aMs.toFixed(1)} ms</td><td>${percent(agreement)} Jaccard</td></tr><tr><td>FP-Growth</td><td>${f.size.toLocaleString()}</td><td>${fMs.toFixed(1)} ms</td><td>${percent(agreement)} Jaccard</td></tr>`;
      $('comparisonNote').textContent = `Compared ${baskets.length.toLocaleString()} ${scope === 'all' ? 'filtered baskets' : `baskets in Segment ${Number(scope) + 1}`} at ${percent(minimumCount / baskets.length)} minimum support and max itemset length ${maximumLength}. ${shared.toLocaleString()} itemsets matched; Jaccard is shared itemsets divided by the union. Timings cover mining only and vary by device.`;
    } catch (error) { showToast(`Comparison error: ${error.message}`); }
    finally { button.disabled = false; button.textContent = 'Compare algorithms'; }
  }, 20);
}
function resetComparison() {
  $('comparisonBody').innerHTML = '<tr><td colspan="4" class="empty-cell">Settings changed. Run the comparison again for current results.</td></tr>';
  $('comparisonNote').textContent = 'Both methods use the current month filter, minimum support, and maximum itemset length.';
}
function resetSegments() {
  segmentBaskets = null;
  $('clusterBody').innerHTML = '<tr><td colspan="6" class="empty-cell">Settings or data changed. Run K-Means again to refresh segment results.</td></tr>';
  $('clusterSizeChart').className = 'bar-chart empty-chart'; $('clusterSizeChart').innerHTML = '<p>Run K-Means to view segment sizes.</p>';
  $('clusterQuality').innerHTML = '<div class="check-icon">◎</div><p>Run K-Means to calculate within-cluster sum of squares.</p>';
  $('clusterNote').textContent = 'K-Means uses presence of the most common products as basket features for the selected month. Associations use the current support and confidence thresholds.';
  $('compareScope').innerHTML = '<option value="all">All filtered baskets</option>';
}

function startTraining() {
  if (isTraining) return;
  const baskets = transactions(filteredRows()); if (baskets.length < 2) { showToast('At least two baskets are needed to train.'); return; }
  isTraining = true; $('trainButton').disabled = true; $('trainButton').textContent = 'Mining baskets…'; $('runState').textContent = 'FP-Growth is running'; $('runDot').style.background = '#F5A524';
  window.setTimeout(() => train(baskets), 20);
}
function train(baskets) {
  try {
    const support = Number($('supportRange').value) / 100, confidence = Number($('confidenceRange').value) / 100, maximumLength = Number($('maxLength').value), minimumCount = Math.ceil(baskets.length * support);
    const tree = buildTree(baskets, minimumCount), all = tree ? mineTree(tree, minimumCount, [], [], maximumLength) : [], counts = new Map(all.map(itemset => [setKey(itemset.items), itemset.count]));
    const itemsets = all.filter(itemset => itemset.items.length >= 2).map(itemset => ({ ...itemset, support: itemset.count / baskets.length })).sort((left, right) => right.support - left.support || right.items.length - left.items.length);
    const rules = [];
    itemsets.forEach(itemset => subsets(itemset.items).forEach(antecedent => {
      const consequent = itemset.items.filter(item => !antecedent.includes(item)), antecedentCount = counts.get(setKey(antecedent)), consequentCount = counts.get(setKey(consequent));
      if (!antecedentCount || !consequentCount) return;
      const ruleConfidence = itemset.count / antecedentCount, lift = ruleConfidence / (consequentCount / baskets.length);
      if (ruleConfidence >= confidence) rules.push({ antecedent, consequent, support: itemset.support, confidence: ruleConfidence, lift, count: itemset.count });
    }));
    rules.sort((left, right) => right.lift - left.lift || right.confidence - left.confidence || right.support - left.support);
    model = { itemsets, rules, baskets, minimumCount, support, confidence, signature: filterSignature() }; renderModel();
  } catch (error) { clearModel('The model could not run. Try a higher support threshold or a smaller itemset length.'); showToast(`Model error: ${error.message}`); }
  finally { isTraining = false; $('trainButton').disabled = false; $('trainButton').innerHTML = '<span>✦</span> Run FP-Growth'; }
}
function renderModel() {
  const { itemsets, rules, baskets, minimumCount, support } = model, topRule = rules[0];
  $('kpiItemsets').textContent = itemsets.length.toLocaleString(); $('kpiConfidence').textContent = topRule ? percent(topRule.confidence) : '—'; $('kpiConfidenceDetail').textContent = topRule ? `${topRule.antecedent.join(' + ')} → ${topRule.consequent.join(' + ')}` : 'No rules meet threshold';
  renderBars($('itemsetsChart'), itemsets.map(itemset => [itemset.items.join(' + '), itemset.support]), 'support'); renderRulesChart(rules); renderTable(rules); $('ruleCount').textContent = `${rules.length} rule${rules.length === 1 ? '' : 's'} meeting thresholds`;
  $('trainingSummary').textContent = `Trained on ${baskets.length.toLocaleString()} baskets. Minimum itemset count: ${minimumCount.toLocaleString()} (${percent(support)} support).`; $('runState').textContent = 'FP-Growth trained'; $('runDot').style.background = '#19B38A';
  const check = itemsets.length ? `At ${percent(support)} minimum support, ${itemsets.length} frequent combinations remain. ${topRule ? `The highest-lift qualified rule has ${percent(topRule.confidence)} confidence and ${topRule.lift.toFixed(2)}× lift.` : 'No rule reaches the current confidence setting.'}` : 'No combinations meet this support threshold. Lower it to reveal patterns.';
  $('methodCheck').innerHTML = `<div class="check-icon">✓</div><p>${check}</p>`; renderInsights(rules);
}
function renderRulesChart(rules) {
  const chart = $('rulesChart'); if (!rules.length) { chart.className = 'rule-chart empty-chart'; chart.innerHTML = '<p>No association rules meet the current settings.</p>'; return; }
  chart.className = 'rule-chart'; const highestLift = Math.max(...rules.slice(0, 5).map(rule => rule.lift));
  chart.innerHTML = rules.slice(0, 5).map(rule => `<div class="rule-column"><div class="metric-bars"><div class="metric-bar confidence" title="Confidence ${percent(rule.confidence)}" style="height:${rule.confidence * 100}%"></div><div class="metric-bar lift" title="Lift ${rule.lift.toFixed(2)}" style="height:${Math.min(100, rule.lift / highestLift * 100)}%"></div></div><div class="rule-label" title="${escapeHtml(rule.antecedent.join(' + '))} → ${escapeHtml(rule.consequent.join(' + '))}">${escapeHtml(rule.antecedent[0])} → ${escapeHtml(rule.consequent[0])}</div></div>`).join('');
}
function interpretation(rule) { return `This combination appears in ${percent(rule.support)} of baskets in the selected month scope.`; }
function renderTable(rules) {
  const body = $('rulesTable'); if (!rules.length) { body.innerHTML = '<tr><td colspan="6" class="empty-cell">No rules meet the current settings. Try lowering confidence or support.</td></tr>'; return; }
  body.innerHTML = rules.slice(0, 8).map(rule => `<tr><td>${escapeHtml(rule.antecedent.join(' + '))}</td><td>${escapeHtml(rule.consequent.join(' + '))}</td><td>${percent(rule.support)}</td><td><span class="metric-chip">${percent(rule.confidence)}</span></td><td><span class="metric-chip lift-chip">${rule.lift.toFixed(2)}×</span></td><td>${escapeHtml(interpretation(rule))}</td></tr>`).join('');
}
function renderInsights(rules) {
  const target = $('insights'); if (!rules.length) { target.innerHTML = '<article class="insight-card muted"><p class="eyebrow">Actionable insight</p><h3>No qualified rules in this selection</h3><p>Lower the support or confidence threshold, or choose a broader month scope, then rerun the model.</p></article>'; return; }
  const first = rules[0], second = rules.find(rule => setKey(rule.antecedent) !== setKey(first.antecedent)) || rules[1] || first;
  target.innerHTML = `<article class="insight-card"><p class="eyebrow">Bundle opportunity</p><h3>${escapeHtml(first.antecedent.join(' + '))} → ${escapeHtml(first.consequent.join(' + '))}</h3><p>When shoppers buy ${escapeHtml(first.antecedent.join(' and '))}, ${percent(first.confidence)} also buy ${escapeHtml(first.consequent.join(' and '))}. This is ${first.lift.toFixed(2)}× the normal rate. Test a co-located display or a small bundle offer.</p></article><article class="insight-card"><p class="eyebrow">Merchandising action</p><h3>${escapeHtml(second.antecedent.join(' + '))} has a companion item</h3><p>This pattern occurs in ${percent(second.support)} of the selected customer-day baskets. Feature ${escapeHtml(second.consequent.join(' and '))} in shelf signage or a digital add-on; validate margin and stock first.</p></article>`;
}
function clearModel(message) {
  resetComparison(); resetSegments();
  model = null; $('kpiItemsets').textContent = '—'; $('kpiConfidence').textContent = '—'; $('kpiConfidenceDetail').textContent = 'run the model';
  $('itemsetsChart').className = 'bar-chart empty-chart'; $('itemsetsChart').innerHTML = '<p>Run FP-Growth to view combinations.</p>'; $('rulesChart').className = 'rule-chart empty-chart'; $('rulesChart').innerHTML = '<p>Train the model to compare rules.</p>';
  $('rulesTable').innerHTML = '<tr><td colspan="6" class="empty-cell">No patterns yet. Configure the thresholds and run FP-Growth.</td></tr>'; $('ruleCount').textContent = 'Train the model to see rules';
  $('insights').innerHTML = `<article class="insight-card muted"><p class="eyebrow">Actionable insight</p><h3>Model insights will appear here</h3><p>${message || 'They update when you change a filter or retrain the model.'}</p></article>`;
  $('methodCheck').innerHTML = '<div class="check-icon">◎</div><p>Run the model to check support, confidence, and lift.</p>'; $('runState').textContent = 'Data ready to analyze'; $('runDot').style.background = '#0B7A5E';
}
function resetFilters() { $('monthFilter').value = 'All'; renderOverview(); resetComparison(); resetSegments(); showToast('Month filter reset.'); }
function updateRange() { $('supportOutput').textContent = `${Number($('supportRange').value).toFixed(1)}%`; $('confidenceOutput').textContent = `${$('confidenceRange').value}%`; resetComparison(); resetSegments(); }
function loadKaggle() {
  if (!Array.isArray(window.KAGGLE_GROCERIES_DATA) || !window.KAGGLE_GROCERIES_DATA.length) { showToast('The included Kaggle data file could not be found. Keep kaggle-groceries-data.js beside index.html.'); return; }
  rows = makeKaggleRows(window.KAGGLE_GROCERIES_DATA); source = { label: 'Kaggle Groceries dataset — Heeral Dedhia', url: KAGGLE_URL }; populateFilters(); $('monthFilter').value = 'All'; renderOverview(); clearModel('Kaggle data is loaded. Run FP-Growth to refresh the patterns.');
  $('importMessage').textContent = `Kaggle dataset loaded: ${rows.length.toLocaleString()} product rows across ${transactions(rows).length.toLocaleString()} customer-day baskets.`;
}
function loadCentralSample() {
  if (!window.CENTRAL_STORE_CSV) { showToast('The included Central Convenience Store sample file could not be found.'); return; }
  try {
    rows = parseCsv(window.CENTRAL_STORE_CSV); source = { label: 'Central Convenience Store Philippines — synthetic sample', url: '' };
    populateFilters(); $('monthFilter').value = 'All'; renderOverview();
    clearModel('Synthetic Central Convenience Store sample is loaded. Run FP-Growth or K-Means to analyze these baskets.');
    $('importMessage').textContent = `Synthetic sample loaded: ${rows.length.toLocaleString()} product rows across ${transactions(rows).length.toLocaleString()} simulated baskets. Transactions are illustrative, not actual store sales.`;
    showToast('Central Convenience Store synthetic sample loaded.');
  } catch (error) { showToast(`Sample data error: ${error.message}`); }
}
function importFile(file) {
  const reader = new FileReader(); reader.onload = () => { try {
    const imported = parseCsv(reader.result); if (imported.length < 2) throw new Error('Add at least two valid product rows.'); rows = imported; source = { label: file.name, url: '' }; populateFilters(); $('monthFilter').value = 'All'; renderOverview(); clearModel('New data is loaded. Review the month filter and run FP-Growth.');
    $('importMessage').textContent = `Loaded ${rows.length.toLocaleString()} product rows across ${transactions(rows).length.toLocaleString()} baskets from ${file.name}.`; showToast('CSV imported successfully.');
  } catch (error) { $('importMessage').textContent = `Import error: ${error.message}`; showToast(error.message); } }; reader.readAsText(file);
}

 $('monthFilter').addEventListener('change', () => { renderOverview(); resetComparison(); resetSegments(); }); $('resetFilters').addEventListener('click', resetFilters); $('supportRange').addEventListener('input', updateRange); $('confidenceRange').addEventListener('input', updateRange); $('maxLength').addEventListener('change', resetComparison); $('clusterCount').addEventListener('change', resetSegments); $('compareScope').addEventListener('change', resetComparison); $('trainButton').addEventListener('click', startTraining); $('fileInput').addEventListener('change', event => event.target.files[0] && importFile(event.target.files[0])); $('loadDemo').addEventListener('click', () => { loadKaggle(); showToast('Included Kaggle data reloaded.'); });
$('compareButton').addEventListener('click', compareAlgorithms);
$('clusterButton').addEventListener('click', clusterBaskets);
$('loadCentralSample').addEventListener('click', loadCentralSample);
loadKaggle(); updateRange(); startTraining();

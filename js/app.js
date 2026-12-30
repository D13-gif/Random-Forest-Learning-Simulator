"use strict";

const CLASS_ORDER = ["Perlu Dukungan", "Berkembang", "Unggul"];
const CLASS_COLORS = ["blue", "violet", "amber"];
const NUMERIC_COLUMNS = new Set([
  "Hours_Studied", "Attendance", "Sleep_Hours", "Previous_Scores",
  "Tutoring_Sessions", "Physical_Activity", "Exam_Score"
]);
const DEFAULTS = { trees: 5, depth: 5, minSplit: 2, minLeaf: 1, maxFeatures: "sqrt", seed: 42 };
const state = {
  rows: [], headers: [], missing: {}, blankRows: 0, source: "", model: null, preprocessed: null,
  page: 1, pageSize: 8, search: "", loading: false
};
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));

function showNotice(message, type) {
  const notice = $("#notice");
  notice.textContent = message;
  notice.className = `notice ${type || "error"}`;
  notice.hidden = false;
  window.scrollTo({ top: 0, behavior: "smooth" });
}
function hideNotice() { $("#notice").hidden = true; }
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}
function parseCSV(text) {
  const records = [];
  let row = [], field = "", quoted = false, blankRows = 0;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { field += '"'; i += 1; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"' && field.length === 0) quoted = true;
    else if (char === ",") { row.push(field); field = ""; }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i += 1;
      row.push(field);
      if (row.some((cell) => cell.trim() !== "")) records.push(row);
      else blankRows += 1;
      row = []; field = "";
    } else field += char;
  }
  if (quoted) throw new Error("CSV memiliki tanda kutip yang tidak berpasangan.");
  if (field.length || row.length) {
    row.push(field);
    if (row.some((cell) => cell.trim() !== "")) records.push(row);
    else blankRows += 1;
  }
  if (records.length < 2) throw new Error("CSV harus memiliki header dan setidaknya satu baris data.");
  const headers = records[0].map((name) => name.trim());
  if (headers.some((name) => !name)) throw new Error("Header CSV tidak boleh kosong.");
  if (new Set(headers).size !== headers.length) throw new Error("CSV memiliki nama kolom duplikat.");
  const targetIndex = headers.indexOf("Exam_Score");
  if (targetIndex < 0) throw new Error("Kolom target Exam_Score tidak ditemukan.");
  const rows = [];
  const issues = [];
  records.slice(1).forEach((cells, index) => {
    if (cells.length > headers.length && cells.slice(headers.length).some((x) => x.trim())) {
      issues.push(`Baris ${index + 2} memiliki kolom tambahan.`);
      return;
    }
    const row = {};
    headers.forEach((name, column) => { row[name] = (cells[column] || "").trim(); });
    const score = row.Exam_Score;
    if (!score || !Number.isFinite(Number(score))) {
      issues.push(`Baris ${index + 2}: Exam_Score kosong atau bukan angka.`);
    }
    for (const name of NUMERIC_COLUMNS) {
      if (headers.includes(name) && row[name] && !Number.isFinite(Number(row[name]))) {
        issues.push(`Baris ${index + 2}: nilai "${row[name]}" pada kolom ${name} bukan angka.`);
      }
    }
    rows.push(row);
  });
  if (issues.length) {
    const examples = issues.slice(0, 4).join(" ");
    throw new Error(`${issues.length} masalah validasi ditemukan. ${examples}${issues.length > 4 ? " Periksa file CSV dan coba lagi." : ""}`);
  }
  if (!rows.length) throw new Error("CSV tidak memiliki baris data valid.");
  return { headers, rows, blankRows };
}
function targetLabel(score) {
  const value = Number(score);
  if (value < 65) return CLASS_ORDER[0];
  if (value < 80) return CLASS_ORDER[1];
  return CLASS_ORDER[2];
}
function loadParsed(parsed, source) {
  state.rows = parsed.rows;
  state.headers = parsed.headers;
  state.blankRows = parsed.blankRows;
  state.source = source;
  state.missing = {};
  state.headers.forEach((name) => {
    state.missing[name] = state.rows.reduce((count, row) => count + (row[name] === "" ? 1 : 0), 0);
  });
  state.model = null;
  state.preprocessed = null;
  state.page = 1;
  state.search = "";
  $("#table-search").value = "";
  $("#file-status").textContent = `${source} · ${state.rows.length.toLocaleString("id-ID")} baris berhasil dimuat`;
  $("#file-status").classList.remove("error");
  hideNotice();
  renderDataset();
  renderDashboard();
  renderPreprocessing();
  renderModelState();
}
function seededRandom(seed) {
  return window.ForestLabRandom.create(seed);
}
function shuffled(values, rng) {
  return window.ForestLabRandom.shuffle(values, rng);
}
function stratifiedSplit(rows, seed) {
  const groups = new Map(CLASS_ORDER.map((name) => [name, []]));
  rows.forEach((row, index) => groups.get(targetLabel(row.Exam_Score)).push(index));
  const possible = Array.from(groups.values()).every((group) => group.length >= 2);
  const rng = seededRandom(seed);
  const train = [], test = [];
  if (possible) {
    groups.forEach((indices) => {
      const items = shuffled(indices, rng);
      let testCount = Math.round(items.length * 0.2);
      testCount = Math.max(1, Math.min(items.length - 1, testCount));
      test.push(...items.slice(0, testCount));
      train.push(...items.slice(testCount));
    });
    return { train: shuffled(train, rng), test: shuffled(test, rng), stratified: true };
  }
  const items = shuffled(rows.map((_, index) => index), rng);
  const cut = Math.max(1, Math.min(rows.length - 1, Math.round(rows.length * 0.8)));
  return { train: items.slice(0, cut), test: items.slice(cut), stratified: false };
}
function median(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
function learnImputers(trainRows, features) {
  const imputers = {};
  for (const feature of features) {
    const values = trainRows.map((row) => row[feature]).filter((value) => value !== "");
    if (!values.length) throw new Error(`Kolom fitur ${feature} seluruhnya kosong pada data latih, sehingga tidak dapat diimputasi.`);
    if (NUMERIC_COLUMNS.has(feature)) {
      imputers[feature] = { type: "numeric", value: median(values.map(Number)) };
    } else {
      const counts = new Map();
      values.forEach((value) => counts.set(value, (counts.get(value) || 0) + 1));
      const mode = Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
      imputers[feature] = { type: "categorical", value: mode ? mode[0] : "" };
    }
  }
  return imputers;
}
function prepareRows(rows, indices, imputers, features) {
  return indices.map((index) => {
    const record = {};
    features.forEach((feature) => {
      const raw = rows[index][feature];
      record[feature] = raw === "" ? imputers[feature].value
        : imputers[feature].type === "numeric" ? Number(raw) : raw;
    });
    record.label = targetLabel(rows[index].Exam_Score);
    record.sourceIndex = index + 2;
    return record;
  });
}
function gini(rows) {
  if (!rows.length) return 0;
  const counts = new Map();
  rows.forEach((row) => counts.set(row.label, (counts.get(row.label) || 0) + 1));
  return 1 - Array.from(counts.values()).reduce((sum, count) => sum + (count / rows.length) ** 2, 0);
}
function majority(rows) {
  const counts = new Map(CLASS_ORDER.map((label) => [label, 0]));
  rows.forEach((row) => counts.set(row.label, (counts.get(row.label) || 0) + 1));
  return CLASS_ORDER.reduce((best, label) => counts.get(label) > counts.get(best) ? label : best, CLASS_ORDER[0]);
}
function featureCandidates(rows, feature) {
  const values = Array.from(new Set(rows.map((row) => row[feature])));
  if (NUMERIC_COLUMNS.has(feature)) {
    const sorted = values.sort((a, b) => a - b);
    let thresholds = sorted.slice(0, -1).map((value, index) => (value + sorted[index + 1]) / 2);
    if (thresholds.length > 24) {
      thresholds = Array.from({ length: 24 }, (_, index) => thresholds[Math.floor(index * (thresholds.length - 1) / 23)]);
    }
    return thresholds.map((threshold) => ({ feature, type: "numeric", threshold }));
  }
  return values.slice(0, 24).map((value) => ({ feature, type: "categorical", value }));
}
function goesLeft(row, split) {
  return split.type === "numeric" ? row[split.feature] <= split.threshold : row[split.feature] === split.value;
}
function buildTree(rows, features, params, rng, depth, availableFeatures) {
  const available = availableFeatures || features;
  const label = majority(rows);
  if (depth >= params.depth || rows.length < params.minSplit || gini(rows) === 0 || !available.length) {
    return { leaf: true, label, count: rows.length, depth, availableFeatures: available.slice(), candidateFeatures: [] };
  }
  const featureCount = params.maxFeatures === "all" ? available.length
    : params.maxFeatures === "sqrt" ? Math.max(1, Math.floor(Math.sqrt(available.length)))
      : Math.min(available.length, Number(params.maxFeatures));
  const candidates = shuffled(available, rng).slice(0, featureCount);
  let best = null, bestImpurity = gini(rows);
  for (const feature of candidates) {
    for (const split of featureCandidates(rows, feature)) {
      const left = [], right = [];
      rows.forEach((row) => (goesLeft(row, split) ? left : right).push(row));
      if (left.length < params.minLeaf || right.length < params.minLeaf) continue;
      const impurity = left.length / rows.length * gini(left) + right.length / rows.length * gini(right);
      if (impurity < bestImpurity - 1e-10) {
        bestImpurity = impurity;
        best = { ...split, left, right };
      }
    }
  }
  if (!best) return { leaf: true, label, count: rows.length, depth, availableFeatures: available.slice(), candidateFeatures: candidates, m: featureCount };
  return {
    leaf: false, feature: best.feature, type: best.type, threshold: best.threshold,
    value: best.value, count: rows.length, depth, m: featureCount,
    availableFeatures: available.slice(), candidateFeatures: candidates,
    left: buildTree(best.left, features, params, rng, depth + 1, available.filter((feature) => feature !== best.feature)),
    right: buildTree(best.right, features, params, rng, depth + 1, available.filter((feature) => feature !== best.feature))
  };
}
function predictTree(node, row) {
  if (node.leaf) return node.label;
  return predictTree(goesLeft(row, node) ? node.left : node.right, row);
}
function predictTreeWithPath(node, row) {
  const path = [];
  let current = node;
  while (!current.leaf) {
    const left = goesLeft(row, current);
    const condition = current.type === "numeric"
      ? `${current.feature} ${left ? "≤" : ">"} ${current.threshold}`
      : `${current.feature} ${left ? "=" : "≠"} ${current.value}`;
    path.push({
      feature: current.feature, condition, branch: left ? "kiri" : "kanan",
      count: current.count, candidateFeatures: current.candidateFeatures
    });
    current = left ? current.left : current.right;
  }
  return { label: current.label, path, leafCount: current.count };
}
function forestPredict(trees, row) {
  const votes = CLASS_ORDER.map((label) => trees.reduce((count, tree) => count + (predictTree(tree, row) === label ? 1 : 0), 0));
  let winner = 0;
  votes.forEach((count, index) => { if (count > votes[winner]) winner = index; });
  return { label: CLASS_ORDER[winner], votes };
}
function computeEvaluation(actual, predicted) {
  const matrix = CLASS_ORDER.map(() => CLASS_ORDER.map(() => 0));
  actual.forEach((label, index) => matrix[CLASS_ORDER.indexOf(label)][CLASS_ORDER.indexOf(predicted[index])] += 1);
  const metrics = CLASS_ORDER.map((label, index) => {
    const tp = matrix[index][index];
    const fp = matrix.reduce((sum, row, i) => sum + (i === index ? 0 : row[index]), 0);
    const fn = matrix[index].reduce((sum, count, j) => sum + (j === index ? 0 : count), 0);
    const precision = tp + fp ? tp / (tp + fp) : 0;
    const recall = tp + fn ? tp / (tp + fn) : 0;
    return { label, precision, recall, f1: precision + recall ? 2 * precision * recall / (precision + recall) : 0, support: tp + fn };
  });
  return {
    matrix, metrics,
    accuracy: actual.length ? actual.filter((label, index) => label === predicted[index]).length / actual.length : 0,
    precision: metrics.reduce((sum, row) => sum + row.precision, 0) / metrics.length,
    recall: metrics.reduce((sum, row) => sum + row.recall, 0) / metrics.length,
    f1: metrics.reduce((sum, row) => sum + row.f1, 0) / metrics.length
  };
}
function formatPct(value) { return `${(value * 100).toFixed(1)}%`; }
function renderDashboard() {
  if (!state.rows.length) return;
  $("#class-chart").className = "class-chart";
  const counts = Object.fromEntries(CLASS_ORDER.map((label) => [label, 0]));
  state.rows.forEach((row) => { counts[targetLabel(row.Exam_Score)] += 1; });
  const max = Math.max(...Object.values(counts), 1);
  $("#stat-rows").textContent = state.rows.length.toLocaleString("id-ID");
  $("#stat-features").textContent = String(state.headers.filter((name) => name !== "Exam_Score").length);
  $("#stat-trees").textContent = state.model ? String(state.model.params.trees) : String(DEFAULTS.trees);
  $("#class-chart").innerHTML = CLASS_ORDER.map((label, index) => `
    <div class="bar-item"><span class="bar-value">${counts[label].toLocaleString("id-ID")}</span>
      <div class="bar-fill ${CLASS_COLORS[index]}" style="height:${Math.max(2, counts[label] / max * 90)}%"></div>
      <span class="bar-label">${escapeHtml(label)}</span></div>`).join("");
  $("#class-legend").innerHTML = CLASS_ORDER.map((label, index) =>
    `<span><i class="legend-${CLASS_COLORS[index]}"></i>${escapeHtml(label)}</span>`).join("");
  const configuredSeed = Number($("#param-seed").value);
  const split = stratifiedSplit(state.rows, Number.isSafeInteger(configuredSeed) ? configuredSeed : DEFAULTS.seed);
  $("#train-count").textContent = split.train.length.toLocaleString("id-ID");
  $("#test-count").textContent = split.test.length.toLocaleString("id-ID");
  $("#prep-train").textContent = split.train.length.toLocaleString("id-ID");
  $("#prep-test").textContent = split.test.length.toLocaleString("id-ID");
  const config = state.model ? state.model.params : DEFAULTS;
  $("#config-summary").innerHTML = [
    ["Jumlah tree", config.trees], ["Max depth", config.depth],
    ["Minimum split / leaf", `${config.minSplit} / ${config.minLeaf}`],
    ["Max features", config.maxFeatures === "all" ? "Semua fitur"
      : config.maxFeatures === "sqrt" ? "√ fitur tersedia per node" : `${config.maxFeatures} per node`],
    ["Random seed", config.seed], ["Kriteria split", "Gini impurity"]
  ].map(([name, value]) => `<div><span>${escapeHtml(name)}</span><strong>${escapeHtml(value)}</strong></div>`).join("");
  $("#dashboard-preprocessing").textContent = state.preprocessed
    ? `Preprocessing selesai · ${state.preprocessed.train.length.toLocaleString("id-ID")} data latih / ${state.preprocessed.test.length.toLocaleString("id-ID")} data uji · Exam_Score dikeluarkan dari fitur.`
    : "Preprocessing belum dijalankan · jalankan sebelum training model.";
  if (state.model) {
    $("#dashboard-metrics").innerHTML = `<div class="metric-inline"><strong>Accuracy ${formatPct(state.model.evaluation.accuracy)}</strong><span>Macro F1 ${formatPct(state.model.evaluation.f1)}</span><span>${state.model.test.length} data uji</span></div>`;
  } else $("#dashboard-metrics").textContent = "Model belum dilatih. Metrik aktual akan muncul di sini.";
  $("#model-status").innerHTML = state.model
    ? `<span class="status-dot" style="background:#26a65b;box-shadow:0 0 0 4px #eaf8ee"></span><div><strong>Model siap digunakan</strong><p>Random Forest dilatih dengan ${state.model.params.trees} tree · ${state.model.test.length.toLocaleString("id-ID")} baris data uji.</p></div><button class="text-button" data-go="evaluation">Lihat evaluasi <span>→</span></button>`
    : `<span class="status-dot"></span><div><strong>Model belum dilatih</strong><p>Latih model untuk melihat evaluasi aktual dari data uji.</p></div><button class="text-button" data-go="forest">Konfigurasi model <span>→</span></button>`;
}
function renderDataset() {
  if (!state.rows.length) return;
  $("#dataset-rows").textContent = state.rows.length.toLocaleString("id-ID");
  $("#dataset-cols").textContent = String(state.headers.length);
  $("#dataset-missing").textContent = Object.values(state.missing).reduce((a, b) => a + b, 0).toLocaleString("id-ID");
  $("#dataset-blank").textContent = state.blankRows.toLocaleString("id-ID");
  $("#table-head").innerHTML = `<tr>${state.headers.map((name) => `<th>${escapeHtml(name)}</th>`).join("")}</tr>`;
  const filtered = state.rows.filter((row) => !state.search || state.headers.some((name) => row[name].toLowerCase().includes(state.search)));
  const pageCount = Math.max(1, Math.ceil(filtered.length / state.pageSize));
  state.page = Math.min(state.page, pageCount);
  const start = (state.page - 1) * state.pageSize;
  $("#table-body").innerHTML = filtered.slice(start, start + state.pageSize).map((row) =>
    `<tr>${state.headers.map((name) => `<td>${escapeHtml(row[name] || "—")}</td>`).join("")}</tr>`).join("");
  $("#table-caption").textContent = `Menampilkan ${filtered.length.toLocaleString("id-ID")} baris yang cocok dari ${state.rows.length.toLocaleString("id-ID")} data.`;
  $("#table-page-info").textContent = filtered.length
    ? `Baris ${start + 1}–${Math.min(start + state.pageSize, filtered.length)} dari ${filtered.length.toLocaleString("id-ID")}`
    : "Tidak ada baris yang cocok.";
  $("#prev-page").disabled = state.page <= 1;
  $("#next-page").disabled = state.page >= pageCount;
  $("#column-info").innerHTML = state.headers.map((name) => {
    const missing = state.missing[name];
    const type = name === "Exam_Score" || NUMERIC_COLUMNS.has(name) ? "Numerik" : "Kategorikal";
    return `<div class="column-item"><strong>${escapeHtml(name)}${name === "Exam_Score" ? " · target" : ""}</strong><small>${type} · ${missing ? `<span class="has-missing">${missing} kosong</span>` : "tanpa nilai kosong"}</small></div>`;
  }).join("");
}
function renderPreprocessing() {
  if (!state.rows.length) return;
  const missingFeatures = state.headers.filter((name) => name !== "Exam_Score" && state.missing[name] > 0);
  const missingTotal = missingFeatures.reduce((sum, name) => sum + state.missing[name], 0);
  const prep = state.preprocessed;
  $("#preprocess-status").textContent = prep
    ? `Selesai · seed ${prep.seed} · ${prep.stratified ? "stratifikasi berhasil" : "stratifikasi tidak memungkinkan; pembagian acak digunakan"} · tidak ada baris dihapus.`
    : "Belum dijalankan.";
  $("#preprocessing-summary").innerHTML = prep
    ? `<strong>${state.rows.length.toLocaleString("id-ID")}</strong> baris diperiksa; <strong>${prep.train.length.toLocaleString("id-ID")}</strong> train / <strong>${prep.test.length.toLocaleString("id-ID")}</strong> test. ${missingTotal} nilai kosong terdeteksi; seluruhnya diimputasi dari statistik data latih. <strong>Exam_Score</strong> dipakai untuk membentuk label, lalu dikeluarkan dari ${prep.features.length} fitur model. Baris sebelum/sesudah cleaning: ${state.rows.length.toLocaleString("id-ID")} / ${prep.train.length + prep.test.length}.`
    : `<strong>${state.rows.length.toLocaleString("id-ID")}</strong> baris dan ${state.headers.length} kolom diperiksa; ${missingTotal} nilai kosong ditemukan pada fitur: ${missingFeatures.length ? missingFeatures.map(escapeHtml).join(", ") : "tidak ada"}. Kolom target akan dikeluarkan setelah label dibentuk. Belum ada imputasi atau split yang dijalankan.`;
  if (!prep) {
    $("#preprocess-head").innerHTML = "<tr><th>Fitur</th><th>Tipe</th><th>Missing value</th><th>Status</th></tr>";
    $("#preprocess-body").innerHTML = state.headers.filter((feature) => feature !== "Exam_Score").map((feature) =>
      `<tr><td>${escapeHtml(feature)}</td><td>${NUMERIC_COLUMNS.has(feature) ? "Numerik" : "Kategorikal"}</td><td>${state.missing[feature]}</td><td>Menunggu preprocessing</td></tr>`).join("");
    return;
  }
  $("#preprocess-head").innerHTML = "<tr><th>Fitur</th><th>Tipe</th><th>Missing sebelum</th><th>Strategi train</th><th>Nilai pengganti</th><th>Missing sesudah</th></tr>";
  $("#preprocess-body").innerHTML = prep.features.map((feature) => {
    const imp = prep.imputers[feature];
    const replacement = imp.type === "numeric" ? Number(imp.value).toFixed(2) : imp.value;
    return `<tr><td>${escapeHtml(feature)}</td><td>${imp.type === "numeric" ? "Numerik" : "Kategorikal"}</td><td>${state.missing[feature]}</td><td>${imp.type === "numeric" ? "Median train" : "Modus train"}</td><td>${escapeHtml(replacement)}</td><td>0</td></tr>`;
  }).join("");
}
function runPreprocessing({ quiet = false } = {}) {
  if (!state.rows.length) {
    showNotice("Muat file CSV terlebih dahulu sebelum preprocessing.", "error");
    return false;
  }
  if (state.rows.length < 2) {
    showNotice("Preprocessing membutuhkan sedikitnya dua baris agar data dapat dibagi menjadi train dan test.", "error");
    return false;
  }
  const seed = Number($("#param-seed").value);
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 2147483647) {
    showNotice("Random seed harus berupa bilangan bulat antara 0 dan 2.147.483.647.", "error");
    return false;
  }
  try {
    const features = state.headers.filter((name) => name !== "Exam_Score");
    if (!features.length) throw new Error("Tidak ada fitur prediktor setelah kolom Exam_Score dikeluarkan.");
    const partition = stratifiedSplit(state.rows, seed);
    const trainRaw = partition.train.map((index) => state.rows[index]);
    const imputers = learnImputers(trainRaw, features);
    state.preprocessed = {
      seed, stratified: partition.stratified, features, imputers,
      train: prepareRows(state.rows, partition.train, imputers, features),
      test: prepareRows(state.rows, partition.test, imputers, features),
      trainIndices: partition.train, testIndices: partition.test
    };
    state.model = null;
    renderPreprocessing();
    renderDashboard();
    renderModelState();
    if (!quiet) showNotice("Preprocessing selesai. Data latih/uji dan imputer siap digunakan; tidak ada baris dihapus.", "success");
    return true;
  } catch (error) {
    state.preprocessed = null;
    renderPreprocessing();
    showNotice(`Preprocessing gagal: ${error.message}`, "error");
    return false;
  }
}
function renderModelState() {
  if (!state.model) {
    $("#evaluation-empty").hidden = false;
    $("#evaluation-results").hidden = true;
    $("#prediction-empty").hidden = false;
    $("#prediction-panel").hidden = true;
    $("#training-summary").textContent = "Model belum dilatih.";
    $("#tree-summary").textContent = "Hasil pohon tampil setelah training.";
  } else {
    renderEvaluation();
    buildPredictionForm();
  }
  renderSimulationViews();
}
function collectTreeNodes(root) {
  const nodes = [];
  function visit(node, path, branch) {
    const item = { id: nodes.length, node, path, branch };
    nodes.push(item);
    if (!node.leaf) {
      const condition = node.type === "numeric" ? `${node.feature} ≤ ${node.threshold}` : `${node.feature} = ${node.value}`;
      visit(node.left, [...path, `${condition} (kiri)`], "Kiri");
      visit(node.right, [...path, `${condition} (kanan)`], "Kanan");
    }
  }
  visit(root, [], "Root");
  return nodes;
}
function updateTreeSelect(select, current) {
  select.innerHTML = state.model.trees.map((_, index) => `<option value="${index}">Tree ${index + 1}</option>`).join("");
  select.value = current;
  if (select.selectedIndex < 0) select.selectedIndex = 0;
}
function renderBootstrapView() {
  const empty = $("#bootstrap-empty"), details = $("#bootstrap-details"), select = $("#bootstrap-tree");
  if (!state.model) {
    empty.hidden = false; details.hidden = true; select.innerHTML = "";
    return;
  }
  empty.hidden = true; details.hidden = false;
  const index = Math.min(Number(select.value) || 0, state.model.trees.length - 1);
  const sample = state.model.bootstrapSamples[index];
  const visibleCount = Math.min(80, sample.rowIds.length);
  const allIds = sample.rowIds.join(", ");
  const duplicates = sample.duplicateRows.map(({ rowId, count }) => `${rowId} (${count}×)`);
  const oob = sample.oobRows;
  details.innerHTML = `<div class="sampling-stats"><div><small>Bootstrap draws</small><strong>${sample.rowIds.length.toLocaleString("id-ID")}</strong></div><div><small>Row unik terpilih</small><strong>${new Set(sample.rowIds).size.toLocaleString("id-ID")}</strong></div><div><small>Duplikat</small><strong>${sample.duplicateRows.length.toLocaleString("id-ID")} ID</strong></div><div><small>Out-of-bag</small><strong>${oob.length.toLocaleString("id-ID")} baris</strong></div></div><h3>Urutan sampel · ${visibleCount} pertama dari ${sample.rowIds.length.toLocaleString("id-ID")}</h3><div class="sample-id-list">${sample.rowIds.slice(0, visibleCount).map((id, draw) => `<span><small>${draw + 1}</small>CSV ${id}</span>`).join("")}</div>${sample.rowIds.length > visibleCount ? `<details class="sample-details"><summary>Lihat semua ${sample.rowIds.length.toLocaleString("id-ID")} indeks bootstrap</summary><p>${escapeHtml(allIds)}</p></details>` : ""}<div class="sample-columns"><div><h3>Row ID terambil lebih dari sekali</h3><p>${duplicates.length ? escapeHtml(duplicates.join(", ")) : "Tidak ada duplikasi pada sampel ini."}</p></div><div><h3>Out-of-bag · ${Math.min(oob.length, 80)} ID pertama</h3><p>${escapeHtml(oob.slice(0, 80).join(", ") || "Tidak ada baris out-of-bag.")}</p>${oob.length > 80 ? `<details class="sample-details"><summary>Lihat semua ${oob.length.toLocaleString("id-ID")} ID OOB</summary><p>${escapeHtml(oob.join(", "))}</p></details>` : ""}</div></div>`;
}
function renderFeatureView() {
  const empty = $("#feature-empty"), details = $("#feature-details");
  const treeSelect = $("#feature-tree"), nodeSelect = $("#feature-node");
  if (!state.model) {
    empty.hidden = false; details.hidden = true; treeSelect.innerHTML = ""; nodeSelect.innerHTML = "";
    return;
  }
  empty.hidden = true; details.hidden = false;
  const treeIndex = Math.min(Number(treeSelect.value) || 0, state.model.trees.length - 1);
  const nodes = collectTreeNodes(state.model.trees[treeIndex]);
  const currentNode = Number(nodeSelect.value);
  nodeSelect.innerHTML = nodes.map((item) => {
    const caption = item.node.leaf ? `${item.branch} · leaf` : `${item.branch} · ${item.node.feature}`;
    return `<option value="${item.id}">${"— ".repeat(item.path.length)}${escapeHtml(caption)}</option>`;
  }).join("");
  if (nodes.some((item) => item.id === currentNode)) nodeSelect.value = String(currentNode);
  const selected = nodes[Number(nodeSelect.value) || 0];
  const node = selected.node;
  const available = node.availableFeatures || [];
  const candidates = node.candidateFeatures || [];
  const excluded = available.filter((feature) => !candidates.includes(feature));
  const split = node.leaf ? "Leaf (tidak ada split)" : `Dipilih untuk split: ${node.type === "numeric" ? `${node.feature} ≤ ${node.threshold}` : `${node.feature} = ${node.value}`}`;
  details.innerHTML = `<div class="node-context"><span>Tree ${treeIndex + 1} · ${selected.path.length ? escapeHtml(selected.path.join(" → ")) : "Root"}</span><strong>${node.count.toLocaleString("id-ID")} sampel pada node</strong></div><div class="feature-columns"><div><h3>Fitur tersedia (${available.length})</h3><div class="chip-list">${available.map((name) => `<span class="feature-chip">${escapeHtml(name)}</span>`).join("") || "<em>Tidak ada fitur tersisa</em>"}</div></div><div><h3>Kandidat acak (m = ${node.m || 0})</h3><div class="chip-list">${candidates.map((name) => `<span class="feature-chip selected">${escapeHtml(name)}</span>`).join("") || "<em>Leaf tidak mengambil kandidat</em>"}</div></div><div><h3>Tidak dipilih (${excluded.length})</h3><div class="chip-list">${excluded.map((name) => `<span class="feature-chip muted">${escapeHtml(name)}</span>`).join("") || "<em>Semua fitur tersedia dipilih</em>"}</div></div></div><div class="callout">Fitur split aktual: <strong>${escapeHtml(split)}</strong>. Pemilihan kandidat diacak ulang per node; fitur yang sudah dipakai tidak tersedia lagi pada jalur turun berikutnya.</div>`;
}
function treeMarkup(node, branch, budget) {
  if (budget.count >= 180) return `<div class="tree-truncated">Sisa cabang disembunyikan agar diagram tetap ringan.</div>`;
  budget.count += 1;
  const leaf = node.leaf;
  const condition = leaf ? `Prediksi: ${node.label}` : node.type === "numeric"
    ? `${node.feature} ≤ ${node.threshold}` : `${node.feature} = ${node.value}`;
  const subline = leaf ? `Leaf · ${node.count} sampel` : `Split · ${node.count} sampel · m=${node.m}`;
  const inner = leaf ? "" : `<div class="tree-branches"><div class="tree-branch"><span class="tree-branch-label">${node.type === "numeric" ? `≤ ${node.threshold}` : `= ${escapeHtml(node.value)}`}</span>${treeMarkup(node.left, "Kiri", budget)}</div><div class="tree-branch"><span class="tree-branch-label">${node.type === "numeric" ? `> ${node.threshold}` : `≠ ${escapeHtml(node.value)}`}</span>${treeMarkup(node.right, "Kanan", budget)}</div></div>`;
  return `<div class="tree-node-wrap"><article class="tree-node ${leaf ? "leaf" : ""}"><small>${branch}</small><strong>${escapeHtml(condition)}</strong><span>${escapeHtml(subline)}</span></article>${inner}</div>`;
}
function renderTreeView() {
  const empty = $("#tree-empty"), visual = $("#tree-visual"), select = $("#visual-tree");
  if (!state.model) {
    empty.hidden = false; visual.hidden = true; select.innerHTML = "";
    return;
  }
  empty.hidden = true; visual.hidden = false;
  const index = Math.min(Number(select.value) || 0, state.model.trees.length - 1);
  visual.innerHTML = treeMarkup(state.model.trees[index], "Root", { count: 0 });
}
function renderSimulationViews() {
  [$("#bootstrap-tree"), $("#feature-tree"), $("#visual-tree")].forEach((select) => {
    if (state.model) updateTreeSelect(select, select.value);
    else select.innerHTML = "";
  });
  renderBootstrapView();
  renderFeatureView();
  renderTreeView();
}
function renderEvaluation() {
  const model = state.model, evaluation = model.evaluation;
  $("#evaluation-empty").hidden = true;
  $("#evaluation-results").hidden = false;
  $("#metric-accuracy").textContent = formatPct(evaluation.accuracy);
  $("#metric-precision").textContent = formatPct(evaluation.precision);
  $("#metric-recall").textContent = formatPct(evaluation.recall);
  $("#metric-f1").textContent = formatPct(evaluation.f1);
  $("#confusion-table").innerHTML = `<thead><tr><th>Aktual ↓ / Prediksi →</th>${CLASS_ORDER.map((label) => `<th>${escapeHtml(label)}</th>`).join("")}</tr></thead><tbody>${evaluation.matrix.map((row, index) => `<tr><th>${escapeHtml(CLASS_ORDER[index])}</th>${row.map((count, column) => `<td class="${index === column ? "confusion-cell" : ""}">${count.toLocaleString("id-ID")}</td>`).join("")}</tr>`).join("")}</tbody>`;
  $("#class-metrics-table").innerHTML = `<thead><tr><th>Kelas</th><th>Precision</th><th>Recall</th><th>F1</th><th>Support</th></tr></thead><tbody>${evaluation.metrics.map((metric) => `<tr><td>${escapeHtml(metric.label)}</td><td>${formatPct(metric.precision)}</td><td>${formatPct(metric.recall)}</td><td>${formatPct(metric.f1)}</td><td>${metric.support}</td></tr>`).join("")}</tbody>`;
  $("#baseline-summary").innerHTML = `Kelas mayoritas data latih: <strong>${escapeHtml(model.baseline.label)}</strong> (${model.baseline.count.toLocaleString("id-ID")} dari ${model.train.length.toLocaleString("id-ID")} data latih). Accuracy baseline pada data uji: <strong>${formatPct(model.baseline.accuracy)}</strong>, dibandingkan Random Forest <strong>${formatPct(evaluation.accuracy)}</strong>.`;
}
function renderTrainingSummary() {
  const model = state.model;
  $("#training-summary").innerHTML = `<div class="training-detail"><div><span>Status</span><strong>Training selesai</strong></div><div><span>Data latih / uji</span><strong>${model.train.length.toLocaleString("id-ID")} / ${model.test.length.toLocaleString("id-ID")}</strong></div><div><span>Fitur digunakan</span><strong>${model.features.length} (Exam_Score dikecualikan)</strong></div><div><span>Imputasi</span><strong>Median / modus dari train</strong></div><div><span>Split criterion</span><strong>Gini impurity</strong></div><div><span>Seed / strategi split</span><strong>${model.params.seed} · ${model.stratified ? "stratified" : "random fallback"}</strong></div></div>`;
  const perTree = model.treePredictions.map((prediction, index) => ({
    index: index + 1, correct: prediction === model.test[0].label, prediction
  }));
  $("#tree-summary").innerHTML = `<div class="tree-bars">${perTree.map((tree) => `<div class="tree-row"><span>Tree ${tree.index}</span><div class="tree-votes"><i style="width:${tree.correct ? 100 : 28}%;background:${tree.correct ? "#65b985" : "#e8af58"}"></i></div><strong>${escapeHtml(tree.prediction)} · ${tree.correct ? "benar" : "salah"}</strong></div>`).join("")}<p style="font-size:8px;color:#99a3b0;margin:2px 0">Prediksi setiap tree dibandingkan pada baris data uji pertama (${escapeHtml(model.test[0].label)} aktual).</p></div>`;
}
function createPredictionField(feature, index) {
  const stat = state.model.imputers[feature];
  let control;
  if (stat.type === "numeric") {
    const nums = state.model.train.map((row) => row[feature]);
    const min = Math.min(...nums), max = Math.max(...nums);
    control = `<input id="predict-${index}" name="${escapeHtml(feature)}" type="number" min="${min}" max="${max}" step="any" value="${stat.value}" required>`;
  } else {
    const values = Array.from(new Set(state.model.train.map((row) => row[feature]))).sort((a, b) => String(a).localeCompare(String(b)));
    control = `<select id="predict-${index}" name="${escapeHtml(feature)}">${values.map((value) => `<option value="${escapeHtml(value)}" ${value === stat.value ? "selected" : ""}>${escapeHtml(value)}</option>`).join("")}</select>`;
  }
  return `<label for="predict-${index}">${escapeHtml(feature)}${control}</label>`;
}
function buildPredictionForm() {
  const model = state.model;
  if (!model) return;
  $("#prediction-empty").hidden = true;
  $("#prediction-panel").hidden = false;
  $("#prediction-fields").innerHTML = model.features.map(createPredictionField).join("");
}
function evaluateInput(row) {
  for (const feature of state.model.features) {
    const value = row[feature];
    if (value === "" || value === undefined) throw new Error(`Isi nilai untuk ${feature}.`);
    if (state.model.imputers[feature].type === "numeric" && !Number.isFinite(Number(value))) {
      throw new Error(`${feature} harus berupa angka.`);
    }
  }
  const out = {};
  state.model.features.forEach((feature) => {
    out[feature] = state.model.imputers[feature].type === "numeric" ? Number(row[feature]) : row[feature];
  });
  return out;
}
function majorityForRows(rows) {
  const counts = new Map(CLASS_ORDER.map((label) => [label, 0]));
  rows.forEach((row) => counts.set(row.label, counts.get(row.label) + 1));
  const label = CLASS_ORDER.reduce((best, current) => counts.get(current) > counts.get(best) ? current : best, CLASS_ORDER[0]);
  return { label, count: counts.get(label) };
}
async function trainModel() {
  if (!state.rows.length) {
    showNotice("Muat file CSV yang memiliki kolom Exam_Score sebelum training.", "error");
    return;
  }
  if (state.rows.length < 2) {
    showNotice("Training membutuhkan setidaknya dua baris data agar data latih dan data uji dapat dipisahkan.", "error");
    return;
  }
  if (state.loading) return;
  const params = {
    trees: Number($("#param-trees").value), depth: Number($("#param-depth").value),
    minSplit: Number($("#param-split").value), minLeaf: Number($("#param-leaf").value),
    maxFeatures: $("#param-features").value, seed: Number($("#param-seed").value)
  };
  if (!Number.isInteger(params.trees) || params.trees < 1 || params.trees > 25
    || !Number.isInteger(params.depth) || params.depth < 1 || params.depth > 12
    || !Number.isInteger(params.minSplit) || params.minSplit < 2
    || !Number.isInteger(params.minLeaf) || params.minLeaf < 1
    || !Number.isSafeInteger(params.seed) || params.seed < 0 || params.seed > 2147483647) {
    showNotice("Parameter tidak valid. Gunakan 1–25 tree, depth 1–12, minimum split ≥ 2, minimum leaf ≥ 1, dan seed 0–2.147.483.647.", "error");
    return;
  }
  if (!state.preprocessed || state.preprocessed.seed !== params.seed) {
    showNotice("Jalankan preprocessing terlebih dahulu dengan random seed yang sama seperti konfigurasi training.", "warning");
    navigate("preprocessing");
    return;
  }
  hideNotice();
  state.loading = true;
  const button = $("#train-button");
  button.disabled = true;
  button.textContent = "Training...";
  $("#progress-track").hidden = false;
  $("#progress-fill").style.width = "0%";
  $("#training-state").textContent = "Membagi data secara stratified...";
  try {
    await new Promise((resolve) => setTimeout(resolve, 20));
    const { features, imputers, train, test, stratified } = state.preprocessed;
    if (!features.length || !test.length) throw new Error("Data latih atau data uji kosong setelah preprocessing.");
    const rng = seededRandom(params.seed);
    const trees = [], bootstrapSamples = [];
    for (let index = 0; index < params.trees; index += 1) {
      $("#training-state").textContent = `Membangun tree ${index + 1} dari ${params.trees}...`;
      const bootstrap = Array.from({ length: train.length }, () => train[Math.floor(rng() * train.length)]);
      trees.push(buildTree(bootstrap, features, params, rng, 0));
      const sampled = new Set(bootstrap.map((row) => row.sourceIndex));
      const frequencies = new Map();
      bootstrap.forEach((row) => frequencies.set(row.sourceIndex, (frequencies.get(row.sourceIndex) || 0) + 1));
      bootstrapSamples.push({
        rowIds: bootstrap.map((row) => row.sourceIndex),
        duplicateRows: Array.from(frequencies.entries()).filter(([, count]) => count > 1).map(([rowId, count]) => ({ rowId, count })),
        oobRows: train.filter((row) => !sampled.has(row.sourceIndex)).map((row) => row.sourceIndex)
      });
      $("#progress-fill").style.width = `${Math.round((index + 1) / params.trees * 100)}%`;
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    $("#training-state").textContent = "Menghitung prediksi data uji...";
    const predicted = test.map((row) => forestPredict(trees, row).label);
    const evaluation = computeEvaluation(test.map((row) => row.label), predicted);
    const baselineClass = majorityForRows(train);
    const baselineCorrect = test.filter((row) => row.label === baselineClass.label).length;
    const treePredictions = trees.map((tree) => predictTree(tree, test[0]));
    state.model = {
      params, features, imputers, train, test, trees, bootstrapSamples, predicted, evaluation, treePredictions,
      baseline: { ...baselineClass, accuracy: baselineCorrect / test.length },
      stratified
    };
    $("#training-state").textContent = "Training selesai.";
    renderDashboard();
    renderPreprocessing();
    renderModelState();
    renderTrainingSummary();
    renderSimulationViews();
    $("#stat-trees").textContent = String(params.trees);
    showNotice(`Training selesai. Evaluasi dihitung pada ${test.length.toLocaleString("id-ID")} baris data uji.`, "success");
  } catch (error) {
    $("#training-state").textContent = "Training gagal.";
    showNotice(`Training gagal: ${error.message}`, "error");
  } finally {
    state.loading = false;
    button.disabled = false;
    button.innerHTML = "<span>▶</span> Latih Random Forest";
  }
}
function setupNavigation() {
  $$(".nav-link").forEach((button) => button.addEventListener("click", () => navigate(button.dataset.page)));
  $$("[data-go]").forEach((button) => button.addEventListener("click", () => navigate(button.dataset.go)));
  $("#mobile-menu").addEventListener("click", () => $("#sidebar").classList.toggle("open"));
}
function navigate(page) {
  $$(".page").forEach((section) => section.classList.toggle("active", section.id === `page-${page}`));
  $$(".nav-link").forEach((button) => button.classList.toggle("active", button.dataset.page === page));
  const active = $(`.nav-link[data-page="${page}"]`);
  $("#page-crumb").textContent = active ? active.textContent.trim() : "Dashboard";
  $("#sidebar").classList.remove("open");
  window.scrollTo({ top: 0, behavior: "smooth" });
}
function setupEvents() {
  $("#csv-file").addEventListener("change", async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    $("#file-status").textContent = `Memeriksa ${file.name}...`;
    try {
      const text = await file.text();
      loadParsed(parseCSV(text), file.name);
      showNotice(`Dataset ${file.name} berhasil dimuat (${state.rows.length.toLocaleString("id-ID")} baris, ${state.headers.length} kolom).`, "success");
    } catch (error) {
      $("#file-status").textContent = error.message;
      $("#file-status").classList.add("error");
      showNotice(error.message, "error");
    } finally { event.target.value = ""; }
  });
  $("#table-search").addEventListener("input", (event) => {
    state.search = event.target.value.toLowerCase().trim();
    state.page = 1;
    renderDataset();
  });
  $("#prev-page").addEventListener("click", () => { state.page -= 1; renderDataset(); });
  $("#next-page").addEventListener("click", () => { state.page += 1; renderDataset(); });
  $("#train-button").addEventListener("click", trainModel);
  $("#preprocess-button").addEventListener("click", () => runPreprocessing());
  $("#prediction-form").addEventListener("submit", (event) => {
    event.preventDefault();
    try {
      const values = Object.fromEntries(new FormData(event.currentTarget).entries());
      const input = evaluateInput(values);
      const results = state.model.trees.map((tree) => predictTreeWithPath(tree, input));
      const votes = CLASS_ORDER.map((label) => results.filter((item) => item.label === label).length);
      let winner = 0;
      votes.forEach((count, index) => { if (count > votes[winner]) winner = index; });
      $("#prediction-result").hidden = false;
      const result = CLASS_ORDER[winner];
      const tone = result === CLASS_ORDER[0] ? "support" : result === CLASS_ORDER[1] ? "developing" : "excellent";
      $("#prediction-result").innerHTML = `<h2>Hasil majority voting</h2><p class="subtitle">${results.length} tree memproses input secara terpisah.</p><span class="predicted-label ${tone}">${escapeHtml(result)}</span><div class="vote-bars">${CLASS_ORDER.map((label, index) => `<div class="vote-bar"><span>${escapeHtml(label)}</span><div><i style="width:${votes[index] / results.length * 100}%"></i></div><strong>${votes[index]} suara</strong></div>`).join("")}</div><h3 class="path-heading">Jalur prediksi setiap tree</h3><div class="tree-paths">${results.map((item, index) => `<details class="path-card"><summary><strong>Tree ${index + 1}</strong><span>${escapeHtml(item.label)}</span></summary>${item.path.length ? `<ol>${item.path.map((step) => `<li><code>${escapeHtml(step.condition)}</code><small>Cabang ${step.branch} · ${step.count} sampel · kandidat: ${step.candidateFeatures.map(escapeHtml).join(", ")}</small></li>`).join("")}</ol>` : "<p>Tree langsung menghasilkan leaf tanpa split.</p>"}<p class="path-leaf">Leaf: <strong>${escapeHtml(item.label)}</strong> · ${item.leafCount} sampel</p></details>`).join("")}</div><p class="disclaimer">Hasil ini adalah estimasi model eksperimen, bukan keputusan akademik resmi.</p>`;
    } catch (error) { showNotice(`Input prediksi tidak valid: ${error.message}`, "error"); }
  });
  $("#reset-prediction").addEventListener("click", () => { buildPredictionForm(); $("#prediction-result").hidden = true; });
  ["bootstrap-tree", "feature-tree", "feature-node", "visual-tree"].forEach((id) => {
    $(`#${id}`).addEventListener("change", () => renderSimulationViews());
  });
  $("#rerun-manual").addEventListener("click", () => {
    ForestLabManual.renderFromControls();
  });
}
async function loadBundledCSV() {
  try {
    const response = await fetch("StudentPerformanceFactors.csv");
    if (!response.ok) throw new Error(`Permintaan CSV gagal (${response.status}).`);
    loadParsed(parseCSV(await response.text()), "StudentPerformanceFactors.csv");
  } catch (error) {
    $("#file-status").textContent = "Pilih file CSV untuk memulai. Jika membuka file langsung, gunakan server statis lokal atau pilih file secara manual.";
    $("#file-status").classList.add("error");
  }
}
setupNavigation();
setupEvents();
ForestLabManual.render(42);
renderDashboard();
loadBundledCSV();

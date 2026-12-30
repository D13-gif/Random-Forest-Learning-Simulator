"use strict";

window.ForestLabManual = (() => {
  const $ = (selector) => document.querySelector(selector);
  const classes = ["Perlu Dukungan", "Berkembang", "Unggul"];
  const classColors = ["#3b82f6", "#8b5cf6", "#f59e0b"];
  const features = [
    { key: "hours", label: "Jam belajar", numeric: true },
    { key: "attendance", label: "Kehadiran", numeric: true },
    { key: "resources", label: "Akses sumber daya", numeric: false },
    { key: "motivation", label: "Motivasi", numeric: false }
  ];
  const rows = [
    { id: 1, hours: 2, attendance: 58, resources: "Low", motivation: "Low", label: classes[0] },
    { id: 2, hours: 3, attendance: 61, resources: "Low", motivation: "Low", label: classes[0] },
    { id: 3, hours: 4, attendance: 70, resources: "Medium", motivation: "Low", label: classes[0] },
    { id: 4, hours: 5, attendance: 72, resources: "Medium", motivation: "Medium", label: classes[1] },
    { id: 5, hours: 6, attendance: 78, resources: "High", motivation: "Medium", label: classes[1] },
    { id: 6, hours: 7, attendance: 82, resources: "Medium", motivation: "High", label: classes[1] },
    { id: 7, hours: 8, attendance: 90, resources: "High", motivation: "High", label: classes[2] },
    { id: 8, hours: 9, attendance: 96, resources: "High", motivation: "High", label: classes[2] }
  ];
  const target = { hours: 6, attendance: 80, resources: "Medium", motivation: "Medium" };
  const manualRows = ["1, 1, 3, 4, 5, 6, 6, 8", "1, 2, 3, 4, 5, 6, 7, 8", "2, 2, 4, 4, 6, 6, 8, 8"];
  const EPSILON = 1e-10;
  const nodeRegistry = new Map();
  const charts = { scatter: null, distribution: null, gain: null, votes: null };
  let nodeId = 0;

  function setMode(index) {
    const manual = $(`#manual-mode-${index}`).value === "manual";
    $(`#manual-rows-${index}`).disabled = !manual;
    $(`#manual-features-${index}`).disabled = !manual;
  }
  function destroyCharts() {
    Object.keys(charts).forEach((key) => {
      if (charts[key]) charts[key].destroy();
      charts[key] = null;
    });
  }
  function renderFromControls() {
    const seed = Number($("#manual-seed").value);
    if (!Number.isSafeInteger(seed) || seed < 0) {
      destroyCharts();
      nodeRegistry.clear();
      nodeId = 0;
      $("#manual-steps").innerHTML = "";
      $("#manual-config-error").textContent = "Seed demonstrasi harus berupa bilangan bulat nol atau lebih.";
      $("#manual-config-error").hidden = false;
      return;
    }
    render(seed, Number($("#manual-max-depth").value));
  }
  function renderControls() {
    $("#manual-tree-configs").innerHTML = Array.from({ length: 3 }, (_, index) => {
      const pool = [features[index % features.length].key, features[(index + 1) % features.length].key];
      return `<div class="manual-tree-control"><div class="step-number">TREE ${index + 1}</div><label>Mode<select id="manual-mode-${index}"><option value="auto">Auto</option><option value="manual">Manual</option></select></label><label>Row ID bootstrap<input id="manual-rows-${index}" value="${manualRows[index]}" disabled></label><label>Allowed features<select id="manual-features-${index}" multiple size="4" disabled>${features.map((feature) => `<option value="${feature.key}" ${pool.includes(feature.key) ? "selected" : ""}>${feature.label}</option>`).join("")}</select><small>Pilih tepat 2 fitur.</small></label></div>`;
    }).join("");
    for (let index = 0; index < 3; index += 1) {
      $(`#manual-mode-${index}`).addEventListener("change", () => {
        setMode(index);
        renderFromControls();
      });
      $(`#manual-rows-${index}`).addEventListener("change", renderFromControls);
      $(`#manual-features-${index}`).addEventListener("change", renderFromControls);
    }
    $("#manual-seed").addEventListener("change", renderFromControls);
    $("#manual-max-depth").addEventListener("change", renderFromControls);
  }
  function manualConfig(index) {
    if ($(`#manual-mode-${index}`).value !== "manual") return { mode: "Auto" };
    const rawIds = $(`#manual-rows-${index}`).value.split(",");
    if (rawIds.length !== rows.length || rawIds.some((value) => !/^\s*[1-8]\s*$/.test(value))) {
      throw new Error(`Tree ${index + 1}: isi tepat ${rows.length} Row ID valid (1–${rows.length}); ID boleh berulang.`);
    }
    const selectedFeatures = Array.from($(`#manual-features-${index}`).selectedOptions).map((option) =>
      features.find((feature) => feature.key === option.value));
    if (selectedFeatures.length !== 2 || selectedFeatures.some((feature) => !feature)) {
      throw new Error(`Tree ${index + 1}: pilih tepat dua allowed features.`);
    }
    return {
      mode: "Manual",
      bootstrap: rawIds.map((value) => rows[Number(value.trim()) - 1]),
      candidates: selectedFeatures
    };
  }
  const entropy = (items) => {
    if (!items.length) return 0;
    const counts = new Map(classes.map((label) => [label, 0]));
    items.forEach((item) => counts.set(item.label, counts.get(item.label) + 1));
    return Array.from(counts.values()).reduce((sum, count) => {
      const p = count / items.length;
      return sum - (p > 0 ? p * Math.log2(p) : 0);
    }, 0);
  };
  const classCounts = (items) => classes.map((label) =>
    items.reduce((count, item) => count + (item.label === label ? 1 : 0), 0));
  const majority = (items) => {
    const counts = new Map(classes.map((label) => [label, 0]));
    items.forEach((item) => counts.set(item.label, counts.get(item.label) + 1));
    return classes.reduce((best, label) => counts.get(label) > counts.get(best) ? label : best, classes[0]);
  };
  const summarizeGroups = (groups, size, parentEntropy, feature) => {
    const childEntropy = groups.reduce((sum, group) => sum + group.rows.length / size * entropy(group.rows), 0);
    const gain = parentEntropy - childEntropy;
    const splitInfo = groups.reduce((sum, group) => {
      const p = group.rows.length / size;
      return sum - (p > 0 ? p * Math.log2(p) : 0);
    }, 0);
    return {
      feature, groups, childEntropy, gain, splitInfo,
      gainRatio: splitInfo > 0 ? gain / splitInfo : null
    };
  };
  const evaluateFeature = (items, feature) => {
    if (items.length < 2) return null;
    const parentEntropy = entropy(items);
    let candidates = [];
    if (feature.numeric) {
      const values = Array.from(new Set(items.map((item) => item[feature.key]))).sort((a, b) => a - b);
      candidates = values.slice(0, -1).map((value, index) => {
        const threshold = (value + values[index + 1]) / 2;
        return {
          threshold,
          groups: [
            { key: `≤ ${threshold}`, rows: items.filter((item) => item[feature.key] <= threshold) },
            { key: `> ${threshold}`, rows: items.filter((item) => item[feature.key] > threshold) }
          ]
        };
      });
    } else {
      const values = Array.from(new Set(items.map((item) => item[feature.key]))).sort();
      candidates = [{
        groups: values.map((value) => ({
          key: value, rows: items.filter((item) => item[feature.key] === value)
        }))
      }];
    }
    return candidates.reduce((best, candidate) => {
      const result = summarizeGroups(candidate.groups, items.length, parentEntropy, feature);
      result.threshold = candidate.threshold;
      result.score = result.gainRatio;
      if (result.gainRatio === null || result.gain <= EPSILON) return best;
      return !best || result.score > best.score ? result : best;
    }, null);
  };
  const fmt = (value) => Number(value).toFixed(3);
  const classMajorityIsPure = (items) => new Set(items.map((item) => item.label)).size === 1;
  const splitDescription = (split) => {
    if (!split) return "Leaf";
    return split.threshold === undefined
      ? `${split.feature.label} (multiway)`
      : `${split.feature.label} ≤ ${split.threshold}`;
  };
  const routeToGroup = (split, item) => {
    if (split.threshold !== undefined) {
      return split.groups[item[split.feature.key] <= split.threshold ? 0 : 1];
    }
    return split.groups.find((group) => group.key === item[split.feature.key]);
  };
  function buildTree(items, config, rng, depth, branch) {
    const base = {
      items, count: items.length, depth, branch,
      entropy: entropy(items), prediction: majority(items), leaf: true,
      reason: "", candidates: [], evaluations: [], children: []
    };
    if (classMajorityIsPure(items)) {
      base.reason = "Homogen: semua baris memiliki kelas yang sama.";
      return base;
    }
    if (depth >= config.maxDepth) {
      base.reason = `Batas kedalaman ${config.maxDepth} tercapai.`;
      return base;
    }
    if (items.length < 2) {
      base.reason = "Tidak cukup baris untuk membuat split.";
      return base;
    }
    const candidates = config.mode === "Manual"
      ? config.allowedFeatures.slice()
      : window.ForestLabRandom.shuffle(features, rng).slice(0, Math.min(2, features.length));
    const evaluations = candidates.map((feature) => ({
      feature, result: evaluateFeature(items, feature)
    }));
    const best = evaluations.reduce((winner, candidate) => {
      if (!candidate.result) return winner;
      return !winner || candidate.result.gainRatio > winner.result.gainRatio ? candidate : winner;
    }, null);
    base.candidates = candidates;
    base.evaluations = evaluations;
    if (!best) {
      base.reason = "Tidak ada split kandidat yang valid (Gain ≤ 0 atau SplitInfo = 0).";
      return base;
    }
    base.leaf = false;
    base.reason = "Split dipilih berdasarkan Gain Ratio tertinggi dari fitur kandidat.";
    base.split = best.result;
    base.selectedFeature = best.feature;
    base.children = best.result.groups.map((group) => ({
      key: group.key,
      node: buildTree(group.rows, config, rng, depth + 1, group.key)
    }));
    return base;
  }
  function predictTree(root, item) {
    let node = root;
    const path = [];
    while (!node.leaf) {
      const group = routeToGroup(node.split, item);
      const child = group && node.children.find((entry) => entry.key === group.key);
      if (!child) return { label: node.prediction, path, reason: "Input tidak memiliki cabang kategori; memakai mayoritas node." };
      path.push(`${splitDescription(node.split)} → ${child.key}`);
      node = child.node;
    }
    return { label: node.prediction, path, reason: node.reason };
  }
  const classFrequencyTable = (items) => {
    const counts = classCounts(items);
    const terms = counts.map((count) => {
      const p = count / items.length;
      return p ? `(${fmt(p)})log₂(${fmt(p)})` : "0";
    });
    return `<table class="manual-metric-table"><thead><tr><th>Kelas</th>${classes.map((label) => `<th>${escapeHtml(label)}</th>`).join("")}<th>Total</th></tr></thead><tbody><tr><th>Frekuensi</th>${counts.map((count) => `<td>${count}</td>`).join("")}<td>${items.length}</td></tr><tr><th>Proporsi</th>${counts.map((count) => `<td>${fmt(count / items.length)}</td>`).join("")}<td>1.000</td></tr></tbody></table><p class="calculation-line">Entropy(node) = −[${terms.join(" + ")}] = <strong>${fmt(entropy(items))} bit</strong></p>`;
  };
  const calcLines = (split, parentEntropy, size) => {
    const entropyTerms = split.groups.map((group) =>
      `(${group.rows.length}/${size}) × ${fmt(entropy(group.rows))}`).join(" + ");
    const splitTerms = split.groups.map((group) => {
      const p = group.rows.length / size;
      return p ? `−(${fmt(p)})log₂(${fmt(p)})` : "0";
    }).join(" + ");
    const counts = split.groups.map((group) => {
      const frequencies = classCounts(group.rows);
      return `<tr><td>${escapeHtml(group.key)}</td><td>${group.rows.length}</td>${frequencies.map((count) => `<td>${count}</td>`).join("")}<td>${fmt(entropy(group.rows))}</td><td>${fmt(group.rows.length / size * entropy(group.rows))}</td></tr>`;
    }).join("");
    return `<table class="manual-metric-table"><thead><tr><th>Kelompok</th><th>n</th>${classes.map((label) => `<th>${escapeHtml(label)}</th>`).join("")}<th>Entropy</th><th>(n/N)×H</th></tr></thead><tbody>${counts}</tbody></table><p class="calculation-line">Entropy atribut = ${entropyTerms} = <strong>${fmt(split.childEntropy)}</strong></p><p class="calculation-line">Gain = H(S) − Entropy atribut = ${fmt(parentEntropy)} − ${fmt(split.childEntropy)} = <strong>${fmt(split.gain)}</strong></p><p class="calculation-line">SplitInfo = ${splitTerms} = <strong>${fmt(split.splitInfo)}</strong></p><p class="calculation-line">GainRatio = ${fmt(split.gain)} / ${fmt(split.splitInfo)} = <strong>${fmt(split.gainRatio)}</strong></p>`;
  };
  function auditNodeMarkup(node, treeIndex) {
    const id = `manual-node-${treeIndex}-${nodeId}`;
    nodeId += 1;
    nodeRegistry.set(id, { node, treeIndex });
    const heading = `Tree ${treeIndex + 1} · ${node.depth === 0 ? "Root" : `Node ${node.branch}`}`;
    const candidates = node.evaluations.map(({ feature, result }) => {
      if (!result) {
        return `<details class="calculation-detail"><summary>${escapeHtml(feature.label)} · tidak ada split valid</summary><p class="calculation-line">Tidak ada kandidat dengan Gain positif dan SplitInfo > 0.</p></details>`;
      }
      return `<details class="calculation-detail"><summary>${escapeHtml(feature.label)} · GainRatio ${fmt(result.gainRatio)}</summary><p class="calculation-line">Atribut: ${escapeHtml(feature.label)}; threshold: ${result.threshold === undefined ? "nilai kategori" : result.threshold}.</p>${calcLines(result, node.entropy, node.count)}</details>`;
    }).join("");
    const children = node.children.map((child) => auditNodeMarkup(child.node, treeIndex)).join("");
    const chosen = node.leaf ? `<p class="manual-result">Berhenti: ${escapeHtml(node.reason)} Kelas leaf: <strong>${escapeHtml(node.prediction)}</strong>.</p>`
      : `<p class="manual-result">${escapeHtml(node.reason)} Atribut terpilih: <strong>${escapeHtml(splitDescription(node.split))}</strong>; Gain Ratio ${fmt(node.split.gainRatio)}.</p>`;
    return `<details class="node-audit" data-node-id="${id}" ${treeIndex === 0 && node.depth === 0 ? "open" : ""}><summary>${escapeHtml(heading)} · ${node.count} baris · H=${fmt(node.entropy)} ${node.leaf ? "· leaf" : ""}</summary><div class="node-audit-content">${classFrequencyTable(node.items)}<p>Kandidat fitur node: ${node.candidates.map((feature) => `<strong>${escapeHtml(feature.label)}</strong>`).join(", ") || "tidak diambil (node berhenti)"}</p>${candidates}${chosen}${children}</div></details>`;
  }
  function treeDiagramMarkup(node, branch, budget) {
    if (budget.count >= 120) return `<div class="tree-truncated">Node berikutnya tidak ditampilkan pada diagram.</div>`;
    budget.count += 1;
    const caption = node.leaf ? `Leaf → ${node.prediction}` : splitDescription(node.split);
    const children = node.leaf ? "" : `<div class="tree-branches">${node.children.map((child) => `<div class="tree-branch"><span class="tree-branch-label">${escapeHtml(child.key)}</span>${treeDiagramMarkup(child.node, child.key, budget)}</div>`).join("")}</div>`;
    return `<div class="tree-node-wrap"><article class="tree-node ${node.leaf ? "leaf" : ""}"><small>${escapeHtml(branch)}</small><strong>${escapeHtml(caption)}</strong><span>${node.count} sampel · prediksi ${escapeHtml(node.prediction)} · H=${fmt(node.entropy)}${node.leaf ? ` · ${escapeHtml(node.reason)}` : ` · GainRatio ${fmt(node.split.gainRatio)}`}</span></article>${children}</div>`;
  }
  function scatterChart() {
    charts.scatter = new Chart($("#manual-scatter-chart"), {
      type: "scatter",
      data: {
        datasets: classes.map((label, index) => ({
          label,
          data: rows.filter((row) => row.label === label)
            .map((row) => ({ x: row.hours, y: row.attendance, rowId: row.id, classLabel: row.label })),
          backgroundColor: classColors[index],
          borderColor: classColors[index],
          pointRadius: 6,
          pointHoverRadius: 8
        }))
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { position: "bottom", labels: { boxWidth: 10, font: { size: 10 } } },
          tooltip: {
            callbacks: {
              title: (items) => `Row ID ${items[0].raw.rowId}`,
              label: (item) => [
                `Jam belajar: ${item.raw.x}`,
                `Kehadiran: ${item.raw.y}%`,
                `Kelas: ${item.raw.classLabel}`
              ]
            }
          }
        },
        scales: {
          x: { title: { display: true, text: "Jam Belajar" }, ticks: { precision: 0 } },
          y: { title: { display: true, text: "Kehadiran (%)" }, beginAtZero: false }
        }
      }
    });
  }
  function distributionChart(trees) {
    const samples = [{ label: "Dataset mini", rows }, ...trees.map((tree, index) => ({
      label: `Tree ${index + 1} · bootstrap`, rows: tree.bootstrap
    }))];
    $("#manual-distribution-table").innerHTML = `<thead><tr><th>Sampel</th>${classes.map((label) => `<th>${escapeHtml(label)}</th>`).join("")}</tr></thead><tbody>${samples.map((sample) => {
      const counts = classCounts(sample.rows);
      return `<tr><th>${escapeHtml(sample.label)}</th>${counts.map((count) => `<td>${count} (${(count / sample.rows.length * 100).toFixed(1)}%)</td>`).join("")}</tr>`;
    }).join("")}</tbody>`;
    charts.distribution = new Chart($("#manual-distribution-chart"), {
      type: "bar",
      data: {
        labels: samples.map((sample) => sample.label),
        datasets: classes.map((label, index) => ({
          label,
          data: samples.map((sample) => classCounts(sample.rows)[index]),
          backgroundColor: classColors[index],
          borderRadius: 4
        }))
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { position: "bottom", labels: { boxWidth: 10, font: { size: 10 } } },
          tooltip: {
            callbacks: {
              label: (item) => {
                const sample = samples[item.dataIndex];
                return `${item.dataset.label}: ${item.raw} (${(item.raw / sample.rows.length * 100).toFixed(1)}%)`;
              }
            }
          }
        },
        scales: {
          x: { stacked: true, ticks: { font: { size: 9 } } },
          y: { stacked: true, beginAtZero: true, ticks: { precision: 0 }, title: { display: true, text: "Jumlah baris" } }
        }
      }
    });
  }
  function gainRatioChart(id) {
    const selected = nodeRegistry.get(id);
    const chartWrap = $("#manual-gain-chart-wrap");
    const empty = $("#manual-gain-empty");
    const tableWrap = $("#manual-gain-table-wrap");
    const table = $("#manual-gain-table");
    if (!selected) {
      chartWrap.hidden = true;
      tableWrap.hidden = true;
      empty.textContent = "Pilih node audit untuk melihat perbandingan.";
      empty.hidden = false;
      return;
    }
    const { node, treeIndex } = selected;
    $("#manual-gain-selection").textContent = `Tree ${treeIndex + 1} · ${node.depth === 0 ? "Root" : `Node ${node.branch}`} · ${node.count} baris`;
    if (!node.evaluations.length) {
      chartWrap.hidden = true;
      tableWrap.hidden = true;
      empty.textContent = `Tree ${treeIndex + 1} · node leaf tanpa kandidat split.`;
      empty.hidden = false;
      if (charts.gain) charts.gain.destroy();
      charts.gain = null;
      return;
    }
    const valid = node.evaluations.some((candidate) => candidate.result);
    const winnerKey = node.selectedFeature && node.selectedFeature.key;
    table.innerHTML = `<thead><tr><th>Kandidat fitur</th><th>Gain</th><th>Split Info</th><th>Gain Ratio</th><th>Status</th></tr></thead><tbody>${node.evaluations.map(({ feature, result }) => `<tr class="${result && feature.key === winnerKey ? "gain-winner" : ""}"><th>${escapeHtml(feature.label)}</th><td>${result ? fmt(result.gain) : "—"}</td><td>${result ? fmt(result.splitInfo) : "—"}</td><td>${result ? fmt(result.gainRatio) : "—"}</td><td>${result ? feature.key === winnerKey ? "Terpilih" : "Valid" : "Tidak valid"}</td></tr>`).join("")}</tbody>`;
    tableWrap.hidden = false;
    empty.hidden = valid;
    chartWrap.hidden = !valid;
    if (!valid) {
      empty.textContent = "Tidak ada Gain Ratio valid pada node ini; tabel menampilkan status kandidat aktual.";
      if (charts.gain) charts.gain.destroy();
      charts.gain = null;
      return;
    }
    if (charts.gain) charts.gain.destroy();
    charts.gain = new Chart($("#manual-gain-chart"), {
      type: "bar",
      data: {
        labels: node.evaluations.map(({ feature }) => feature.label),
        datasets: [{
          label: "Gain Ratio",
          data: node.evaluations.map(({ result }) => result ? result.gainRatio : null),
          backgroundColor: node.evaluations.map(({ feature, result }) =>
            !result ? "#e5e7eb" : feature.key === winnerKey ? "#16a34a" : "#94a3b8"),
          borderRadius: 4
        }]
      },
      options: {
        indexAxis: "y",
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (item) => {
                const result = node.evaluations[item.dataIndex].result;
                return result ? [
                  `Gain: ${fmt(result.gain)}`,
                  `Split Information: ${fmt(result.splitInfo)}`,
                  `Gain Ratio: ${fmt(result.gainRatio)}`
                ] : "Tidak ada split valid";
              }
            }
          }
        },
        scales: { x: { beginAtZero: true, title: { display: true, text: "Gain Ratio" } } }
      }
    });
  }
  function voteChart(trees, votes, winnerIndex) {
    charts.votes = new Chart($("#manual-vote-chart"), {
      type: "bar",
      data: {
        labels: classes,
        datasets: [{
          label: "Suara",
          data: votes,
          backgroundColor: classColors,
          borderColor: classColors.map((color, index) => index === winnerIndex ? "#17243a" : "#ffffff"),
          borderWidth: classes.map((_, index) => index === winnerIndex ? 3 : 1),
          borderRadius: 5
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { label: (item) => `${item.raw} dari ${trees.length} tree` } }
        },
        scales: {
          x: { grid: { display: false } },
          y: { beginAtZero: true, max: trees.length, ticks: { precision: 0, stepSize: 1 } }
        }
      }
    });
  }
  function render(seed, maxDepth = 4) {
    destroyCharts();
    nodeRegistry.clear();
    nodeId = 0;
    $("#manual-steps").innerHTML = "";
    $("#manual-config-error").hidden = true;
    $("#manual-data").innerHTML = rows.map((row) =>
      `<tr><td>${row.id}</td><td>${row.hours}</td><td>${row.attendance}%</td><td>${row.resources}</td><td>${row.motivation}</td><td>${escapeHtml(row.label)}</td></tr>`).join("");
    if (!Number.isInteger(maxDepth) || maxDepth < 1 || maxDepth > 8) {
      $("#manual-config-error").textContent = "Batas kedalaman harus berupa bilangan bulat 1–8.";
      $("#manual-config-error").hidden = false;
      return;
    }
    const rng = window.ForestLabRandom.create(seed);
    const totalCounts = classCounts(rows);
    const totalEntropy = entropy(rows);
    let trees;
    try {
      trees = Array.from({ length: 3 }, (_, index) => {
        const config = manualConfig(index);
        const bootstrap = config.bootstrap || Array.from({ length: rows.length }, () => rows[Math.floor(rng() * rows.length)]);
        const treeConfig = {
          mode: config.mode, maxDepth,
          allowedFeatures: config.candidates || features
        };
        const root = buildTree(bootstrap, treeConfig, rng, 0, "Root");
        const prediction = predictTree(root, target);
        const seen = new Set(bootstrap.map((row) => row.id));
        return {
          mode: config.mode, bootstrap, root, prediction,
          candidates: root.candidates,
          duplicates: Array.from(new Set(bootstrap.map((row) => row.id))).filter((id) => bootstrap.filter((row) => row.id === id).length > 1),
          oob: rows.filter((row) => !seen.has(row.id)).map((row) => row.id)
        };
      });
      $("#manual-config-error").hidden = true;
    } catch (error) {
      $("#manual-config-error").textContent = error.message;
      $("#manual-config-error").hidden = false;
      return;
    }
    const votes = classes.map((label) => trees.filter((tree) => tree.prediction.label === label).length);
    const winnerIndex = classes.reduce((best, label, index) => votes[index] > votes[best] ? index : best, 0);
    const bootstrapCards = trees.map((tree, index) => {
      const oob = tree.oob.length ? tree.oob.join(", ") : "tidak ada";
      return `<div class="step-card"><div class="step-number">BOOTSTRAP · TREE ${index + 1} · ${tree.mode.toUpperCase()}</div><h3>${tree.bootstrap.length} pengambilan with replacement</h3><p>Row ID: <code>${tree.bootstrap.map((row) => row.id).join(", ")}</code></p><p>Duplikat: <strong>${tree.duplicates.join(", ") || "tidak ada"}</strong> · OOB: <strong>${oob}</strong></p><p>Prediksi root-to-leaf: <strong>${escapeHtml(tree.prediction.label)}</strong></p></div>`;
    }).join("");
    const treeCards = trees.map((tree, index) => {
      const route = tree.prediction.path.length ? tree.prediction.path.join(" → ") : "Root langsung menjadi leaf";
      return `<article class="manual-tree-result"><div class="card-heading"><div><h3>Tree ${index + 1} · ${tree.mode} · depth max ${maxDepth}</h3><p>Root ${tree.root.leaf ? "leaf" : `memilih ${escapeHtml(splitDescription(tree.root.split))}`}</p></div><span class="tag">${escapeHtml(tree.prediction.label)}</span></div><div class="manual-tree-diagram">${treeDiagramMarkup(tree.root, "Root", { count: 0 })}</div><p class="calculation-line">Jalur input: ${escapeHtml(route)}</p><p class="manual-result">Leaf menghasilkan <strong>${escapeHtml(tree.prediction.label)}</strong>. ${escapeHtml(tree.prediction.reason)}</p><h4>Perhitungan lengkap setiap node</h4>${auditNodeMarkup(tree.root, index)}</article>`;
    }).join("");
    const treeVoteCards = trees.map((tree, index) => {
      const route = tree.prediction.path.length ? tree.prediction.path.join(" → ") : "Root langsung leaf";
      return `<div class="manual-tree-vote class-tone-${classes.indexOf(tree.prediction.label)}"><span>Tree ${index + 1}</span><strong>${escapeHtml(tree.prediction.label)}</strong><small>${escapeHtml(route)}</small></div>`;
    }).join("");
    const entropyTerms = totalCounts.map((count) => {
      const p = count / rows.length;
      return p ? `(${fmt(p)})log₂(${fmt(p)})` : "0";
    });
    $("#manual-steps").innerHTML = `
      <article class="step-card"><div class="step-number">01 · DATASET & ENTROPY TOTAL</div><h3>Distribusi kelas pada data contoh</h3><p>Contoh delapan siswa mini (bukan baris CSV atau hasil evaluasi). Target input: 6 jam belajar, kehadiran 80%, akses Medium, motivasi Medium.</p>${classFrequencyTable(rows)}<p class="calculation-line">H(S) = −[${entropyTerms.join(" + ")}] = <strong>${fmt(totalEntropy)} bit</strong></p></article>
      <article class="step-card"><div class="step-number">02 · BOOTSTRAP</div><h3>Sampling with replacement untuk setiap tree</h3><p>Seed ${seed}; setiap tree mengambil ${rows.length} observasi. Baris yang terambil lebih dari sekali dihitung berulang; OOB adalah ID yang tidak terambil.</p><div class="manual-steps">${bootstrapCards}</div></article>
      <article class="step-card wide-card manual-visualization-card"><div class="step-number">VISUALISASI · DATA MINI & BOOTSTRAP</div><h3>Jelajahi data aktual</h3><div class="manual-chart-grid"><section class="manual-chart-panel"><h4>Jam belajar vs kehadiran</h4><p>Setiap titik adalah satu Row ID dataset mini; arahkan kursor untuk detailnya.</p><div class="manual-chart-wrap"><canvas id="manual-scatter-chart" aria-label="Scatter plot jam belajar dan kehadiran per kelas" role="img"></canvas></div></section><section class="manual-chart-panel"><h4>Distribusi kelas sebelum dan sesudah bootstrap</h4><p>Warna menunjukkan kelas; setiap bootstrap mengambil delapan baris.</p><div class="manual-chart-wrap"><canvas id="manual-distribution-chart" aria-label="Distribusi kelas dataset dan bootstrap" role="img"></canvas></div><div class="table-wrap manual-chart-table-wrap"><table id="manual-distribution-table" class="manual-chart-table"></table></div></section></div></article>
      <article class="step-card"><div class="step-number">03 · RANDOM FEATURE SELECTION</div><h3>Kandidat fitur per node</h3><p>Auto mengacak dua dari empat fitur pada setiap node. Manual menggunakan tepat dua fitur yang diizinkan untuk tree itu. Detail kandidat, atribut terbaik, dan rumus per node ada pada audit tree.</p><p>Batas kedalaman demo: <strong>${maxDepth}</strong>. Node homogen, tanpa split valid, atau pada batas ini berhenti menjadi leaf.</p></article>
      <article class="step-card wide-card"><div class="step-number">04 · REKURSI & PERHITUNGAN</div><h3>Hitung ulang Gain Ratio di setiap node</h3><p>Entropy node dan frekuensi kelas dihitung pada subset baris node. Setiap kandidat menampilkan kelompok split, frekuensi kelas, entropy anak, substitusi weighted entropy, Gain, SplitInfo, dan GainRatio. Cabang non-homogen diproses kembali sampai kondisi berhenti.</p><section class="manual-gain-panel"><div class="manual-gain-heading"><div><h4>Perbandingan Gain Ratio per node</h4><p id="manual-gain-selection">Pilih node audit tree untuk melihat nilai aktual.</p></div><span class="gain-winner-key">Hijau = kandidat terpilih</span></div><div id="manual-gain-empty" class="chart-empty" hidden></div><div id="manual-gain-chart-wrap" class="manual-chart-wrap manual-gain-chart-wrap" hidden><canvas id="manual-gain-chart" aria-label="Perbandingan Gain Ratio kandidat fitur node" role="img"></canvas></div><div id="manual-gain-table-wrap" class="table-wrap manual-chart-table-wrap" hidden><table id="manual-gain-table" class="manual-chart-table"></table></div></section><div class="manual-tree-results">${treeCards}</div></article>
      <article class="step-card wide-card manual-voting-card"><div class="step-number">05 · MAJORITY VOTING</div><h3>Hasil tiga prediksi dan jumlah suara</h3><p>Target contoh: jam belajar 6, kehadiran 80%, akses Medium, motivasi Medium. Jalur prediksi tiap tree berasal dari struktur aktual di atas.</p><div class="manual-vote-layout"><div class="manual-chart-wrap manual-vote-chart-wrap"><canvas id="manual-vote-chart" aria-label="Jumlah suara aktual untuk setiap kelas" role="img"></canvas></div><div class="manual-vote-summary"><div class="manual-vote-winner class-tone-${winnerIndex}">Pemenang · <strong>${escapeHtml(classes[winnerIndex])}</strong> · ${votes[winnerIndex]} dari ${trees.length} suara</div><div class="manual-tree-votes">${treeVoteCards}</div></div></div><div class="manual-result">Majority vote = <strong>${escapeHtml(classes[winnerIndex])}</strong>. Jika seri, urutan kelas tetap: Perlu Dukungan → Berkembang → Unggul.</div><p>Demo manual menggunakan Gain Ratio; Random Forest utama tetap memakai Gini impurity.</p></article>`;
    $("#manual-steps").querySelectorAll(".node-audit").forEach((details) => {
      details.addEventListener("toggle", () => {
        if (details.open) gainRatioChart(details.dataset.nodeId);
      });
    });
    scatterChart();
    distributionChart(trees);
    voteChart(trees, votes, winnerIndex);
    const firstAuditableNode = Array.from(nodeRegistry.entries())
      .find(([, entry]) => entry.node.evaluations.length);
    const firstNode = firstAuditableNode ? firstAuditableNode[0] : nodeRegistry.keys().next().value;
    if (firstNode) gainRatioChart(firstNode);
  }
  const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
  renderControls();
  return { render, renderFromControls };
})();

let project = null;
let runnerState = {};
const selectedIds = new Set();

const $ = (id) => document.getElementById(id);

// Progressive light-dismiss fallback for browsers without native dialog closedby="any"
if (!('closedBy' in HTMLDialogElement.prototype)) {
  const outside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => {
      pressedOutside = outside(e, dialog);
    });
    dialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && outside(e, dialog)) dialog.close();
    });
  }
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function appendLog(entry) {
  const box = $('log-container');
  const div = document.createElement('div');
  div.className = `log-line log-${entry.level || 'info'}`;
  const t = new Date(entry.time || Date.now()).toLocaleTimeString('id-ID', { hour12: false });
  const timeSpan = document.createElement('span');
  timeSpan.className = 'log-time';
  timeSpan.textContent = `[${t}]`;
  div.appendChild(timeSpan);
  div.appendChild(document.createTextNode(entry.message));
  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
}

function formatDurationTotal(scenes) {
  const totalSec = scenes.reduce((acc, s) => acc + (Number(s.durationSec) || 0), 0);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}m ${String(secs).padStart(2, '0')}d (${totalSec} dtk)`;
}

function renderState() {
  const browserPill = $('pill-browser');
  if (runnerState.browserOpen) {
    browserPill.textContent = 'Chrome: Terbuka & Siap';
    browserPill.className = 'pill pill-ok';
  } else {
    browserPill.textContent = 'Chrome: Belum Dibuka';
    browserPill.className = 'pill pill-muted';
  }

  const running = Boolean(runnerState.running);
  const paused = Boolean(runnerState.paused);

  $('btn-start-batch').disabled = running;
  $('btn-dry-run').disabled = running;
  $('btn-pause').disabled = !running || paused;
  $('btn-resume').disabled = !running || !paused;
  $('btn-stop').disabled = !running;
  $('btn-run-selected').disabled = running || selectedIds.size === 0;

  const banner = $('pause-banner');
  banner.hidden = !paused;
  if (paused) {
    $('pause-reason').textContent = runnerState.pauseReason || 'Menunggu konfirmasi sutradara.';
    const hasCurrentIdx = Number.isInteger(runnerState.currentSceneIndex) && runnerState.currentSceneIndex >= 0;
    $('btn-edit-failed').hidden = !hasCurrentIdx;
  }

  const total = runnerState.totalScenes || (project?.scenes?.length || 0);
  const doneFiles = (project?.scenes || []).filter((s) => s.fileExists).length;
  const completed = running ? runnerState.completedScenes || 0 : doneFiles;
  const pct = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;

  $('progress-fill').style.inlineSize = `${pct}%`;
  $('progress-bar').setAttribute('aria-valuenow', String(pct));
  $('progress-label').textContent = `${completed} / ${total} scene selesai (${pct}%)`;

  if (project) renderTable();
}

function getSceneBadge(scene) {
  const rt = runnerState.sceneStatuses?.[scene.id];
  if (rt?.status === 'running') return { text: 'Menyiapkan...', cls: 'badge-running' };
  if (rt?.status === 'waiting_render') return { text: 'Merender di Flow...', cls: 'badge-running' };
  if (rt?.status === 'extracting_frame') return { text: 'Ekstrak Last Frame...', cls: 'badge-running' };
  if (rt?.status === 'dry_run_ok') return { text: 'Dry-Run OK', cls: 'badge-done' };
  if (rt?.status === 'error') return { text: 'Error', cls: 'badge-error', title: rt.error };
  if (rt?.status === 'done' || scene.fileExists) return { text: 'Tersimpan ✓', cls: 'badge-done' };
  return { text: 'Menunggu', cls: 'badge-cut' };
}

function renderTable() {
  const tbody = $('shots-tbody');
  tbody.innerHTML = '';

  const scenes = project.scenes || [];
  const estafetCount = scenes.filter((s) => s.transitionFromPrev === 'last-frame').length;
  $('project-summary').textContent = `${scenes.length} scene • Total durasi ±${formatDurationTotal(scenes)} • ${estafetCount} estafet Last-Frame • Folder: ${project.outputFolder}`;

  scenes.forEach((scene, idx) => {
    const tr = document.createElement('tr');

    // Checkbox
    const tdCheck = document.createElement('td');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = selectedIds.has(scene.id);
    cb.setAttribute('aria-label', `Pilih Shot ${idx + 1}`);
    cb.addEventListener('change', () => {
      if (cb.checked) selectedIds.add(scene.id);
      else selectedIds.delete(scene.id);
      $('btn-run-selected').disabled = Boolean(runnerState.running) || selectedIds.size === 0;
    });
    tdCheck.appendChild(cb);
    tr.appendChild(tdCheck);

    // Sticky Row Header
    const thShot = document.createElement('th');
    thShot.scope = 'row';
    thShot.textContent = `Shot ${String(idx + 1).padStart(2, '0')}`;
    tr.appendChild(thShot);

    // Title + Dialogue
    const tdTitle = document.createElement('td');
    const tDiv = document.createElement('div');
    tDiv.className = 'shot-title';
    tDiv.textContent = scene.title;
    const actDiv = document.createElement('div');
    actDiv.className = 'shot-act';
    actDiv.textContent = `${scene.act || 'Babak'} • ${scene.camera || ''}`;
    const dlgDiv = document.createElement('div');
    dlgDiv.className = 'shot-dialogue';
    dlgDiv.textContent = scene.dialogue || '(Tanpa dialog)';
    tdTitle.append(tDiv, actDiv, dlgDiv);
    tr.appendChild(tdTitle);

    // Duration
    const tdDur = document.createElement('td');
    tdDur.textContent = `${scene.durationSec} dtk`;
    tr.appendChild(tdDur);

    // Transition
    const tdTrans = document.createElement('td');
    const transBadge = document.createElement('span');
    if (scene.transitionFromPrev === 'last-frame') {
      transBadge.className = 'badge badge-estafet';
      transBadge.textContent = '🔗 Estafet Frame';
    } else {
      transBadge.className = 'badge badge-cut';
      transBadge.textContent = '✂️ Cut';
    }
    tdTrans.appendChild(transBadge);
    tr.appendChild(tdTrans);

    // Output filename & preview links
    const tdFile = document.createElement('td');
    const code = document.createElement('code');
    code.className = 'file-code';
    code.textContent = scene.outputFilename;
    tdFile.appendChild(code);

    if (scene.outputUrl) {
      const aVid = document.createElement('a');
      aVid.href = scene.outputUrl;
      aVid.target = '_blank';
      aVid.className = 'file-link';
      aVid.textContent = '▶ Putar MP4';
      tdFile.appendChild(aVid);
    }
    if (scene.lastFrameUrl) {
      const aImg = document.createElement('a');
      aImg.href = scene.lastFrameUrl;
      aImg.target = '_blank';
      aImg.className = 'file-link';
      aImg.textContent = '🖼 Last Frame';
      tdFile.appendChild(aImg);
    }
    tr.appendChild(tdFile);

    // Status
    const tdStatus = document.createElement('td');
    const st = getSceneBadge(scene);
    const stBadge = document.createElement('span');
    stBadge.className = `badge ${st.cls}`;
    stBadge.textContent = st.text;
    if (st.title) stBadge.title = st.title;
    tdStatus.appendChild(stBadge);
    tr.appendChild(tdStatus);

    // Actions
    const tdAct = document.createElement('td');
    const actRow = document.createElement('div');
    actRow.className = 'btn-row';

    const btnEdit = document.createElement('button');
    btnEdit.type = 'button';
    btnEdit.className = 'btn btn-ghost btn-sm';
    btnEdit.textContent = '✏️ Edit';
    btnEdit.addEventListener('click', () => openSceneModal(idx));

    const btnRunOne = document.createElement('button');
    btnRunOne.type = 'button';
    btnRunOne.className = 'btn btn-secondary btn-sm';
    btnRunOne.textContent = '▶ 1 Shot';
    btnRunOne.title = 'Render hanya scene ini (1 output)';
    btnRunOne.disabled = Boolean(runnerState.running);
    btnRunOne.addEventListener('click', () => startBatch({ selectedSceneIds: [scene.id], skipExisting: false }));

    const btnDel = document.createElement('button');
    btnDel.type = 'button';
    btnDel.className = 'btn btn-danger-ghost btn-sm';
    btnDel.textContent = '🗑';
    btnDel.setAttribute('aria-label', `Hapus Shot ${idx + 1}`);
    btnDel.addEventListener('click', async () => {
      if (!confirm(`Hapus "${scene.title}" dari daftar scene?`)) return;
      project.scenes.splice(idx, 1);
      selectedIds.delete(scene.id);
      await saveCurrentProject();
    });

    actRow.append(btnEdit, btnRunOne, btnDel);
    tdAct.appendChild(actRow);
    tr.appendChild(tdAct);

    tbody.appendChild(tr);
  });
}

async function loadAll() {
  const [health, proj] = await Promise.all([api('/api/health'), api('/api/project')]);
  const ffPill = $('pill-ffmpeg');
  if (health.ffmpeg?.available) {
    ffPill.textContent = 'FFmpeg: Siap ✓';
    ffPill.className = 'pill pill-ok';
  } else {
    ffPill.textContent = 'FFmpeg: Tidak Ditemukan';
    ffPill.className = 'pill pill-warn';
  }
  project = proj;
  $('input-project-name').value = project.name;
  runnerState = health.state || {};
  renderState();
}

async function saveCurrentProject() {
  project.name = $('input-project-name').value.trim() || 'Proyek Film Anak';
  project = await api('/api/project', {
    method: 'PUT',
    body: JSON.stringify(project),
  });
  renderState();
  appendLog({ level: 'success', message: `Proyek "${project.name}" tersimpan (${project.scenes.length} scene).` });
}

function openSceneModal(idx = -1) {
  const dlg = $('dialog-scene');
  $('edit-scene-index').value = String(idx);
  if (idx >= 0) {
    const s = project.scenes[idx];
    $('dialog-scene-title').textContent = `Edit Shot ${String(idx + 1).padStart(2, '0')}`;
    $('edit-title').value = s.title || '';
    $('edit-act').value = s.act || '';
    $('edit-duration').value = s.durationSec || 12;
    $('edit-transition').value = s.transitionFromPrev || 'cut';
    $('edit-camera').value = s.camera || '';
    $('edit-ingredients').value = (s.ingredients || []).join(', ');
    $('edit-dialogue').value = s.dialogue || '';
    $('edit-prompt').value = s.prompt || '';
  } else {
    $('dialog-scene-title').textContent = 'Tambah Scene Baru';
    $('edit-title').value = `Scene ${project.scenes.length + 1}`;
    $('edit-act').value = 'Babak 1';
    $('edit-duration').value = 12;
    $('edit-transition').value = 'cut';
    $('edit-camera').value = 'Medium Shot';
    $('edit-ingredients').value = '';
    $('edit-dialogue').value = '';
    $('edit-prompt').value = '';
  }
  $('edit-prompt-count').textContent = `${$('edit-prompt').value.length} karakter`;
  dlg.showModal();
}

$('edit-prompt').addEventListener('input', (e) => {
  $('edit-prompt-count').textContent = `${e.target.value.length} karakter`;
});

$('dialog-scene').addEventListener('close', async () => {
  const dlg = $('dialog-scene');
  const val = dlg.returnValue;
  dlg.returnValue = '';
  if (val !== 'save') return;

  const idx = Number($('edit-scene-index').value);
  const sceneObj = {
    id: idx >= 0 ? project.scenes[idx].id : `shot-${Date.now()}`,
    title: $('edit-title').value.trim(),
    act: $('edit-act').value.trim(),
    durationSec: Number($('edit-duration').value) || 12,
    transitionFromPrev: $('edit-transition').value,
    camera: $('edit-camera').value.trim(),
    ingredients: $('edit-ingredients').value
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    dialogue: $('edit-dialogue').value.trim(),
    prompt: $('edit-prompt').value.trim(),
  };

  if (idx >= 0) project.scenes[idx] = sceneObj;
  else project.scenes.push(sceneObj);

  await saveCurrentProject();
});

function getFlowSetup() {
  const lengthMode = $('setup-length-mode').value || 'per-scene';
  const nextPending = (project?.scenes || []).find((s) => !s.fileExists) || (project?.scenes || [])[0];
  const previewLen =
    lengthMode === 'per-scene' && nextPending?.durationSec
      ? Math.min(15, Math.max(4, Number(nextPending.durationSec)))
      : 15;
  return {
    mediaType: $('setup-media-type').value,
    mode: $('setup-mode').value,
    aspectRatio: $('setup-aspect').value,
    model: $('setup-model').value.trim() || 'Omni 1.2 Flash',
    resolution: $('setup-resolution').value,
    lengthMode,
    lengthSec: previewLen,
    outputCount: $('setup-output-count').value,
  };
}

async function startBatch(overrides = {}) {
  try {
    await saveCurrentProject();
    const payload = {
      dryRun: false,
      skipExisting: $('opt-skip-existing').checked,
      autoSanitizePrompts: $('opt-auto-sanitize').checked,
      maxPromptRetries: Number($('opt-max-retries').value ?? 2),
      onRenderError: $('opt-on-error').value || 'pause',
      cooldownSec: Number($('opt-cooldown').value) || 8,
      renderTimeoutSec: Number($('opt-timeout').value) || 420,
      flowSetup: getFlowSetup(),
      ...overrides,
    };
    await api('/api/batch/start', { method: 'POST', body: JSON.stringify(payload) });
  } catch (err) {
    appendLog({ level: 'error', message: err.message });
  }
}

async function openSelectorsModal(runInspectFirst = false) {
  const dlg = $('dialog-selectors');
  try {
    let selectors;
    let report = null;
    if (runInspectFirst) {
      const res = await api('/api/browser/inspect', { method: 'POST' });
      selectors = res.selectors;
      report = res.inspection;
    } else {
      [selectors, report] = await Promise.all([api('/api/selectors'), api('/api/inspect-report')]);
    }

    $('selectors-json-editor').value = JSON.stringify(selectors, null, 2);
    if (report) {
      $('inspect-preview-box').hidden = false;
      $('inspect-meta').textContent = `Terakhir dipindai: ${new Date(report.inspectedAt).toLocaleString('id-ID')} • URL: ${report.url} • ${report.totalElements} elemen interaktif ditemukan.`;
      $('inspect-img').src = `/api/inspect-screenshot?t=${Date.now()}`;
    } else {
      $('inspect-preview-box').hidden = true;
    }
    if (!dlg.open) dlg.showModal();
  } catch (err) {
    appendLog({ level: 'error', message: err.message });
  }
}

$('dialog-selectors').addEventListener('close', async () => {
  const dlg = $('dialog-selectors');
  const val = dlg.returnValue;
  dlg.returnValue = '';
  if (val !== 'save') return;
  try {
    const parsed = JSON.parse($('selectors-json-editor').value);
    await api('/api/selectors', { method: 'PUT', body: JSON.stringify(parsed) });
  } catch (err) {
    appendLog({ level: 'error', message: `Format JSON selector tidak valid: ${err.message}` });
  }
});

$('btn-reinspect-modal').addEventListener('click', () => openSelectorsModal(true));

// Import CSV / JSON Modal
$('import-file-input').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  $('import-text').value = await file.text();
});

$('dialog-import').addEventListener('close', async () => {
  const dlg = $('dialog-import');
  const val = dlg.returnValue;
  dlg.returnValue = '';
  if (val !== 'import') return;
  const raw = $('import-text').value.trim();
  if (!raw) return;

  try {
    if (raw.startsWith('{') || raw.startsWith('[')) {
      const parsed = JSON.parse(raw);
      const nextProj = Array.isArray(parsed) ? { ...project, scenes: parsed } : parsed;
      project = await api('/api/project', { method: 'PUT', body: JSON.stringify(nextProj) });
      $('input-project-name').value = project.name;
      renderState();
      appendLog({ level: 'success', message: `Berhasil impor JSON (${project.scenes.length} scene).` });
    } else {
      project = await api('/api/project/import-csv', {
        method: 'POST',
        body: JSON.stringify({ csvText: raw, projectName: $('input-project-name').value }),
      });
      renderState();
    }
  } catch (err) {
    appendLog({ level: 'error', message: `Gagal impor: ${err.message}` });
  }
});

// Wire top buttons
$('btn-open-chrome').addEventListener('click', async () => {
  try {
    await api('/api/browser/open', { method: 'POST', body: JSON.stringify({ url: 'https://flow.google.com' }) });
  } catch (err) {
    appendLog({ level: 'error', message: err.message });
  }
});

$('btn-inspect-ui').addEventListener('click', () => openSelectorsModal(true));
$('btn-open-selectors').addEventListener('click', () => openSelectorsModal(false));
$('btn-test-setup').addEventListener('click', async () => {
  try {
    await api('/api/browser/apply-setup', {
      method: 'POST',
      body: JSON.stringify(getFlowSetup()),
    });
  } catch (err) {
    appendLog({ level: 'error', message: err.message });
  }
});

$('btn-download-latest').addEventListener('click', async () => {
  try {
    const firstMissing = (project?.scenes || []).findIndex((s) => !s.fileExists);
    const targetIdx = firstMissing >= 0 ? firstMissing : 0;
    await api('/api/browser/download-latest', {
      method: 'POST',
      body: JSON.stringify({ sceneIndex: targetIdx }),
    });
    project = await api('/api/project');
    renderState();
  } catch (err) {
    appendLog({ level: 'error', message: err.message });
  }
});
$('btn-start-batch').addEventListener('click', () => startBatch({ dryRun: false }));
$('btn-dry-run').addEventListener('click', () => startBatch({ dryRun: true, skipExisting: false }));
$('btn-run-selected').addEventListener('click', () =>
  startBatch({ selectedSceneIds: Array.from(selectedIds), skipExisting: false })
);

$('btn-pause').addEventListener('click', () => api('/api/batch/pause', { method: 'POST' }));
$('btn-resume').addEventListener('click', () => api('/api/batch/resume', { method: 'POST' }));
$('btn-resume-banner').addEventListener('click', () => api('/api/batch/resume', { method: 'POST' }));
$('btn-skip-banner').addEventListener('click', () => api('/api/batch/skip-current', { method: 'POST' }));
$('btn-edit-failed').addEventListener('click', () => {
  if (Number.isInteger(runnerState.currentSceneIndex) && runnerState.currentSceneIndex >= 0) {
    openSceneModal(runnerState.currentSceneIndex);
  }
});
$('btn-stop').addEventListener('click', () => api('/api/batch/stop', { method: 'POST' }));
$('btn-stop-banner').addEventListener('click', () => api('/api/batch/stop', { method: 'POST' }));

$('btn-sanitize-all').addEventListener('click', async () => {
  try {
    project = await api('/api/project/sanitize-prompts', { method: 'POST' });
    renderState();
  } catch (err) {
    appendLog({ level: 'error', message: err.message });
  }
});

$('btn-save-project').addEventListener('click', saveCurrentProject);
$('btn-open-output').addEventListener('click', () => api('/api/output/open-folder', { method: 'POST' }));
$('btn-add-scene').addEventListener('click', () => openSceneModal(-1));
$('btn-open-import').addEventListener('click', () => {
  $('import-text').value = '';
  $('import-file-input').value = '';
  $('dialog-import').showModal();
});

$('btn-export-json').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${project.projectSlug || 'film'}_shotlist.json`;
  a.click();
  URL.revokeObjectURL(a.href);
});

$('btn-reset-preset').addEventListener('click', async () => {
  if (!confirm('Muat ulang 24 shot preset "Pahlawan Super di Rumah Bima"?')) return;
  project = await api('/api/project/reset-preset', { method: 'POST' });
  $('input-project-name').value = project.name;
  selectedIds.clear();
  renderState();
});

$('check-all-scenes').addEventListener('change', (e) => {
  selectedIds.clear();
  if (e.target.checked && project?.scenes) {
    project.scenes.forEach((s) => selectedIds.add(s.id));
  }
  renderState();
});

$('btn-clear-logs').addEventListener('click', () => {
  $('log-container').innerHTML = '';
});

let bgmCatalog = [];

function updateBgmDesc() {
  const id = $('postprod-bgm-select').value;
  const item = bgmCatalog.find((t) => t.id === id);
  $('postprod-bgm-desc').textContent = item
    ? `${item.mood} • Artis: ${item.artist} • Lisensi: ${item.license}`
    : '';
  $('btn-preview-bgm').disabled = !item || id === 'none';
}

function setPostProdProgress(prog) {
  const box = $('postprod-progress');
  if (!prog || !prog.running) {
    box.hidden = true;
    return;
  }
  const pct = Math.max(0, Math.min(100, Number(prog.percent) || 0));
  box.hidden = false;
  $('postprod-error').hidden = true;
  $('postprod-progress-el').value = pct;
  $('postprod-progress-pct').textContent = `${pct}%`;
  $('postprod-progress-text').textContent = `⏳ ${prog.step || 'Merender Film Final 1080p...'}`;
  $('btn-render-final').disabled = true;
  $('btn-render-final').textContent = `⏳ Merender (${pct}%)...`;
}

function showPostProdError(msg) {
  $('postprod-progress').hidden = true;
  $('btn-render-final').disabled = false;
  $('btn-render-final').textContent = '🎞️ Render Film Final (1080p)';
  if (!msg) {
    $('postprod-error').hidden = true;
    return;
  }
  $('postprod-error-text').textContent = `❌ Render gagal: ${msg}`;
  $('postprod-error').hidden = false;
}

function showPostProdResult(res) {
  if (!res || !res.finalMp4Url || !(Number(res.sizeMb) > 0)) {
    $('postprod-result').hidden = true;
    return;
  }
  $('postprod-result').hidden = false;
  $('postprod-result-meta').textContent = ` ${res.clipCount} scene • Durasi ${res.durationSec} dtk • Ukuran ${res.sizeMb} MB (1920×1080, -14 LUFS)`;
  $('link-final-mp4').href = res.finalMp4Url;
  $('link-final-srt').href = res.srtUrl;
  $('link-final-thumb').href = res.thumbUrl;
  $('link-final-kit').href = res.uploadKitUrl;
}

async function loadPostProdCatalog() {
  const data = await api('/api/postprod/bgm-catalog');
  bgmCatalog = data.catalog || [];
  const sel = $('postprod-bgm-select');
  sel.innerHTML = '';
  for (const t of bgmCatalog) {
    const opt = document.createElement('option');
    opt.value = t.id;
    opt.textContent = `${t.name} (${t.durationLabel})`;
    sel.appendChild(opt);
  }
  updateBgmDesc();
  if (data.running) {
    setPostProdProgress(data.progress || { running: true, percent: 2, step: 'Sedang merender Film Final...' });
  } else {
    $('postprod-progress').hidden = true;
  }
  showPostProdResult(data.lastResult);
}

$('postprod-bgm-select').addEventListener('change', updateBgmDesc);

$('btn-preview-bgm').addEventListener('click', () => {
  const id = $('postprod-bgm-select').value;
  if (!id || id === 'none') return;
  const player = $('bgm-audio-player');
  player.src = `/api/postprod/bgm-preview/${encodeURIComponent(id)}`;
  player.play().catch(() => {});
});

$('btn-render-final').addEventListener('click', async () => {
  try {
    await saveCurrentProject();
    $('postprod-error').hidden = true;
    setPostProdProgress({ running: true, percent: 1, step: 'Mengirim permintaan render Film Final 1080p...' });

    let customBgmBase64 = null;
    let customBgmName = null;
    const customFile = $('postprod-custom-bgm').files?.[0];
    if (customFile) {
      const buf = await customFile.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) {
        bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      customBgmBase64 = btoa(bin);
      customBgmName = customFile.name;
    }

    await api('/api/postprod/render-final', {
      method: 'POST',
      body: JSON.stringify({
        bgmId: $('postprod-bgm-select').value,
        bgmVolumeDb: Number($('pp-bgm-vol').value) || -22,
        enableIntro: $('pp-intro').checked,
        enableOutro: $('pp-outro').checked,
        enableSubtitles: $('pp-subtitles').checked,
        enableChapterBadges: $('pp-chapters').checked,
        enableSfx: $('pp-sfx').checked,
        autoTrimSilence: $('pp-autotrim').checked,
        useWhisperSync: true,
        customBgmBase64,
        customBgmName,
      }),
    });
  } catch (err) {
    showPostProdError(err.message);
    appendLog({ level: 'error', message: err.message });
  }
});

// Connect SSE stream
function connectEvents() {
  const es = new EventSource('/api/events');
  es.addEventListener('init', (ev) => {
    const data = JSON.parse(ev.data);
    runnerState = data.state || {};
    $('log-container').innerHTML = '';
    (data.logs || []).forEach(appendLog);
    renderState();
    if (data.postprod) {
      if (data.postprod.running) setPostProdProgress(data.postprod.progress);
      if (data.postprod.lastResult) showPostProdResult(data.postprod.lastResult);
    }
  });
  es.addEventListener('log', (ev) => {
    appendLog(JSON.parse(ev.data));
  });
  es.addEventListener('state', async (ev) => {
    const prevCompleted = runnerState.completedScenes || 0;
    runnerState = JSON.parse(ev.data);
    if ((runnerState.completedScenes || 0) !== prevCompleted) {
      project = await api('/api/project');
    }
    renderState();
  });
  es.addEventListener('postprod_progress', (ev) => {
    setPostProdProgress(JSON.parse(ev.data));
  });
  es.addEventListener('postprod_done', (ev) => {
    $('postprod-progress').hidden = true;
    $('postprod-error').hidden = true;
    $('btn-render-final').disabled = false;
    $('btn-render-final').textContent = '🎞️ Render Film Final (1080p)';
    showPostProdResult(JSON.parse(ev.data));
  });
  es.addEventListener('postprod_error', (ev) => {
    const payload = JSON.parse(ev.data || '{}');
    showPostProdError(payload.error || 'Terjadi kesalahan saat merender film final.');
  });
}

await loadAll();
await loadPostProdCatalog();
connectEvents();

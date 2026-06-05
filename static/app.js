(function () {
  var LS_KEY = "nettoyage-steps-v2";

  var KIND_OPTIONS = [
    { v: "remove_between_chars", label: "Supprimer tout entre deux délimiteurs" },
    { v: "regex_replace", label: "Remplacer (regex)" },
    { v: "delete_lines_matching", label: "Supprimer les lignes qui contiennent…" },
    { v: "delete_lines_not_matching", label: "Garder seulement les lignes qui contiennent…" },
    { v: "remove_empty_lines", label: "Supprimer les lignes vides" },
  ];

  var fileList = document.getElementById("file-list");
  var editor = document.getElementById("editor");
  var btnSave = document.getElementById("btn-save");
  var btnSaveAs = document.getElementById("btn-save-as");
  var btnExportDocx = document.getElementById("btn-export-docx");
  var btnNew = document.getElementById("btn-new");
  var btnApplyClean = document.getElementById("btn-apply-clean");
  var btnUndoClean = document.getElementById("btn-undo-clean");
  var btnAddStep = document.getElementById("btn-add-step");
  var currentFileEl = document.getElementById("current-file");
  var statusEl = document.getElementById("status");
  var stepsContainer = document.getElementById("steps-container");
  var mistralStatusEl = document.getElementById("mistral-status");
  var mistralModelEl = document.getElementById("mistral-model");
  var mistralInstructionEl = document.getElementById("mistral-instruction");
  var mistralLengthEl = document.getElementById("mistral-hint-length");
  var btnMistral = document.getElementById("btn-mistral");
  var rulesListEl = document.getElementById("rules-list");
  var ruleNameEl = document.getElementById("rule-name");
  var ruleTypeEl = document.getElementById("rule-type");
  var ruleRegexFieldsEl = document.getElementById("rule-regex-fields");
  var rulePythonFieldsEl = document.getElementById("rule-python-fields");
  var ruleRegexEl = document.getElementById("rule-regex");
  var ruleReplacementEl = document.getElementById("rule-replacement");
  var ruleFlagsEl = document.getElementById("rule-flags");
  var rulePythonCodeEl = document.getElementById("rule-python-code");
  var ruleDescriptionEl = document.getElementById("rule-description");
  var ruleTestResultEl = document.getElementById("rule-test-result");
  var btnRuleTest = document.getElementById("btn-rule-test");
  var btnRuleSave = document.getElementById("btn-rule-save");
  var regexGenInstructionEl = document.getElementById("regex-gen-instruction");
  var regexGenTypeEl = document.getElementById("regex-gen-type");
  var btnGenerateRegex = document.getElementById("btn-generate-regex");
  var regexGenResultEl = document.getElementById("regex-gen-result");

  var MISTRAL_LS_MODEL = "mistral-model-pref";
  var MISTRAL_MAX_CHARS = 100000;

  var currentPath = null;
  var dirty = false;
  var contentBeforeClean = null;
  var rulesLibrary = [];
  var ruleFormTestedOk = false;
  var lastGeneratedTransformation = null;

  function setStatus(msg, type) {
    statusEl.textContent = msg || "";
    statusEl.className = "status" + (type ? " " + type : "");
  }

  function updateToolbar() {
    if (currentPath) {
      currentFileEl.innerHTML = "Édition : <strong>" + escapeHtml(currentPath) + "</strong>";
    } else {
      currentFileEl.textContent = "Aucun fichier (édition locale possible)";
    }
    btnSave.disabled = !dirty;
    btnUndoClean.disabled = contentBeforeClean === null;
  }

  function escapeHtml(s) {
    var d = document.createElement("div");
    d.textContent = s;
    return d.innerHTML;
  }

  function defaultStep() {
    return {
      kind: "remove_between_chars",
      note: "",
      pattern: "",
      replacement: "",
      flags: "",
      open_char: "(",
      close_char: ")",
    };
  }

  function loadStepsFromStorage() {
    try {
      var raw = localStorage.getItem(LS_KEY);
      if (!raw) return [defaultStep()];
      var arr = JSON.parse(raw);
      if (!Array.isArray(arr) || !arr.length) return [defaultStep()];
      return arr.map(normalizeStep);
    } catch (e) {
      return [defaultStep()];
    }
  }

  function normalizeStep(s) {
    var o = typeof s === "object" && s ? s : {};
    return {
      kind: o.kind || "regex_replace",
      note: o.note != null ? String(o.note) : "",
      pattern: o.pattern != null ? String(o.pattern) : "",
      replacement: o.replacement != null ? String(o.replacement) : "",
      flags: o.flags != null ? String(o.flags) : "",
      open_char: o.open_char != null ? String(o.open_char) : "(",
      close_char: o.close_char != null ? String(o.close_char) : ")",
    };
  }

  function saveStepsToStorage(steps) {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(steps));
    } catch (e) {}
  }

  var steps = loadStepsFromStorage();

  function stepsToPayload() {
    return steps.map(function (s) {
      var p = {
        kind: s.kind,
        note: s.note || "",
        replacement: s.replacement,
        flags: s.flags,
        open_char: s.open_char,
        close_char: s.close_char,
      };
      if (
        s.kind === "regex_replace" ||
        s.kind === "delete_lines_matching" ||
        s.kind === "delete_lines_not_matching"
      ) {
        p.pattern = s.pattern || "";
      }
      return p;
    });
  }

  function renderSteps() {
    stepsContainer.innerHTML = "";
    steps.forEach(function (step, index) {
      var card = document.createElement("div");
      card.className = "step-card";

      var head = document.createElement("div");
      head.className = "step-head";
      var title = document.createElement("span");
      title.className = "step-num";
      title.textContent = "Étape " + (index + 1);
      head.appendChild(title);

      var moveUp = document.createElement("button");
      moveUp.type = "button";
      moveUp.className = "btn-icon";
      moveUp.textContent = "↑";
      moveUp.disabled = index === 0;
      moveUp.title = "Monter";
      moveUp.addEventListener("click", function () {
        if (index > 0) {
          var t = steps[index - 1];
          steps[index - 1] = steps[index];
          steps[index] = t;
          saveStepsToStorage(steps);
          renderSteps();
        }
      });
      head.appendChild(moveUp);

      var moveDown = document.createElement("button");
      moveDown.type = "button";
      moveDown.className = "btn-icon";
      moveDown.textContent = "↓";
      moveDown.disabled = index === steps.length - 1;
      moveDown.title = "Descendre";
      moveDown.addEventListener("click", function () {
        if (index < steps.length - 1) {
          var t = steps[index + 1];
          steps[index + 1] = steps[index];
          steps[index] = t;
          saveStepsToStorage(steps);
          renderSteps();
        }
      });
      head.appendChild(moveDown);

      var del = document.createElement("button");
      del.type = "button";
      del.className = "btn-icon danger";
      del.textContent = "×";
      del.title = "Supprimer cette étape";
      del.addEventListener("click", function () {
        if (steps.length <= 1) {
          steps[index] = defaultStep();
        } else {
          steps.splice(index, 1);
        }
        saveStepsToStorage(steps);
        renderSteps();
      });
      head.appendChild(del);

      card.appendChild(head);

      card.appendChild(textField("note", "Rappel pour vous (objectif, exemples de lignes visées — ignoré par le moteur)", step.note, function (v) {
        step.note = v;
        saveStepsToStorage(steps);
      }, false, 2));

      var kindRow = document.createElement("div");
      kindRow.className = "field-row";
      var kindLab = document.createElement("label");
      kindLab.textContent = "Type";
      var kindSel = document.createElement("select");
      kindSel.className = "input-full";
      KIND_OPTIONS.forEach(function (opt) {
        var o = document.createElement("option");
        o.value = opt.v;
        o.textContent = opt.label;
        kindSel.appendChild(o);
      });
      kindSel.value = step.kind;
      kindSel.addEventListener("change", function () {
        step.kind = kindSel.value;
        saveStepsToStorage(steps);
        renderSteps();
      });
      kindRow.appendChild(kindLab);
      kindRow.appendChild(kindSel);
      card.appendChild(kindRow);

      if (step.kind === "regex_replace") {
        card.appendChild(textField("pattern", "Motif (regex)", step.pattern, function (v) {
          step.pattern = v;
          saveStepsToStorage(steps);
        }));
        card.appendChild(textField("replacement", "Remplacement (vide = effacer la correspondance)", step.replacement, function (v) {
          step.replacement = v;
          saveStepsToStorage(steps);
        }));
        card.appendChild(textField("flags", "Drapeaux (i, m, s)", step.flags, function (v) {
          step.flags = v;
          saveStepsToStorage(steps);
        }, true));
      } else if (step.kind === "delete_lines_matching" || step.kind === "delete_lines_not_matching") {
        var patHint = step.kind === "delete_lines_matching"
          ? "Une ligne = un motif ; la ligne est supprimée si **au moins un** motif la touche. Lignes commençant par # = commentaire."
          : "Une ligne = un motif ; on **garde** une ligne si au moins un motif la touche. Lignes # = commentaire.";
        card.appendChild(textField("pattern", "Motif(s) regex, une ligne par motif (OU logique). " + patHint, step.pattern, function (v) {
          step.pattern = v;
          saveStepsToStorage(steps);
        }, false, 6));
        card.appendChild(textField("flags", "Drapeaux (i, m, s)", step.flags, function (v) {
          step.flags = v;
          saveStepsToStorage(steps);
        }, true));
      } else if (step.kind === "remove_between_chars") {
        card.appendChild(textField("open", "Début (ex. « ( »)", step.open_char, function (v) {
          step.open_char = v;
          saveStepsToStorage(steps);
        }, true));
        card.appendChild(textField("close", "Fin (ex. « ) »)", step.close_char, function (v) {
          step.close_char = v;
          saveStepsToStorage(steps);
        }, true));
      }

      stepsContainer.appendChild(card);
    });
  }

  function textField(name, label, value, onInput, shortInput, textareaRows) {
    var rows = textareaRows != null ? textareaRows : 2;
    var row = document.createElement("div");
    row.className = "field-row";
    var lab = document.createElement("label");
    lab.textContent = label;
    var inp = document.createElement(shortInput ? "input" : "textarea");
    if (!shortInput) {
      inp.rows = rows;
    }
    inp.className = shortInput ? "input-full input-short" : "input-full";
    inp.value = value;
    inp.addEventListener("input", function () {
      onInput(inp.value);
    });
    row.appendChild(lab);
    row.appendChild(inp);
    return row;
  }

  btnAddStep.addEventListener("click", function () {
    steps.push(defaultStep());
    saveStepsToStorage(steps);
    renderSteps();
  });

  async function loadFiles() {
    var r = await fetch("/api/files");
    var data = await r.json();
    fileList.innerHTML = "";
    data.files.forEach(function (path) {
      var li = document.createElement("li");
      var b = document.createElement("button");
      b.type = "button";
      b.textContent = path;
      if (path === currentPath) b.classList.add("active");
      b.addEventListener("click", function () {
        openFile(path);
      });
      li.appendChild(b);
      fileList.appendChild(li);
    });
  }

  async function openFile(path) {
    if (dirty && !confirm("Modifications non enregistrées. Continuer sans enregistrer ?")) {
      return;
    }
    var r = await fetch("/api/file/" + encodeURIComponent(path));
    if (!r.ok) {
      setStatus("Impossible de lire le fichier.", "err");
      return;
    }
    var data = await r.json();
    currentPath = data.path;
    editor.value = data.content;
    dirty = false;
    contentBeforeClean = null;
    setStatus("");
    updateToolbar();
    refreshMistralHintLength();
    loadFiles();
  }

  function promptForSavePath() {
    var name = window.prompt(
      "Chemin dans workspace (ex. : notes.txt ou dossier/notes.txt)",
      currentPath || ""
    );
    if (!name || !name.trim()) return null;
    var path = name.trim().replace(/\\/g, "/");
    if (path.includes("..")) {
      alert("Chemin invalide.");
      return null;
    }
    return path;
  }

  function suggestedSaveBasename() {
    if (!currentPath) return "document.txt";
    var segs = String(currentPath).replace(/\\/g, "/").split("/");
    return segs[segs.length - 1] || "document.txt";
  }

  /**
   * Ouvre la boîte système « Enregistrer sous » (Chrome, Edge, Opera…).
   * Réécriture : true si le fichier a été écrit sur le disque via le sélecteur.
   * @returns {Promise<{ path: string, wroteLocally: boolean } | null>}
   */
  async function pickSavePathWithNativeDialog() {
    if (typeof window.showSaveFilePicker === "function") {
      try {
        var handle = await window.showSaveFilePicker({
          suggestedName: suggestedSaveBasename(),
          types: [
            {
              description: "Fichier texte",
              accept: {
                "text/plain": [".txt", ".md", ".text", ".json", ".csv", ".log"],
              },
            },
          ],
        });
        var writable = await handle.createWritable();
        await writable.write(new Blob([editor.value], { type: "text/plain;charset=utf-8" }));
        await writable.close();
        var name = String(handle.name || "")
          .trim()
          .replace(/\\/g, "/");
        if (!name || name.includes("..")) {
          setStatus("Nom de fichier invalide pour la copie serveur.", "err");
          return null;
        }
        if (name.indexOf("/") !== -1) {
          name = name.replace(/^.*\//, "");
        }
        return { path: name, wroteLocally: true };
      } catch (e) {
        if (e && e.name === "AbortError") return null;
        setStatus("Enregistrer sous : " + (e && e.message ? e.message : String(e)), "err");
        return null;
      }
    }
    var p = promptForSavePath();
    if (!p) return null;
    return { path: p, wroteLocally: false };
  }

  async function putContentToServer(path, options) {
    options = options || {};
    setStatus("Enregistrement sur le serveur…");
    var r = await fetch("/api/file/" + encodeURIComponent(path), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: editor.value }),
    });
    if (!r.ok) {
      setStatus("Échec de l'enregistrement sur le serveur.", "err");
      return;
    }
    dirty = false;
    if (options.wroteLocally) {
      setStatus(
        "Fichier enregistré à l’emplacement choisi ; copie synchronisée dans workspace sous « " +
          path +
          " ».",
        "ok"
      );
    } else {
      setStatus("Enregistré.", "ok");
    }
    updateToolbar();
    loadFiles();
    setTimeout(function () {
      setStatus("");
    }, options.wroteLocally ? 3500 : 2000);
  }

  async function saveFile() {
    var path = currentPath;
    var wroteLocally = false;
    if (!path) {
      var picked = await pickSavePathWithNativeDialog();
      if (!picked) {
        setStatus("Enregistrement annulé.", "err");
        return;
      }
      path = picked.path;
      wroteLocally = picked.wroteLocally;
      currentPath = path;
      updateToolbar();
    }
    await putContentToServer(path, { wroteLocally: wroteLocally });
  }

  async function saveAs() {
    var picked = await pickSavePathWithNativeDialog();
    if (!picked) {
      setStatus("Enregistrement annulé.", "err");
      return;
    }
    currentPath = picked.path;
    updateToolbar();
    await putContentToServer(picked.path, { wroteLocally: picked.wroteLocally });
  }

  function exportDocxFilename() {
    var base = "export";
    if (currentPath) {
      var last = currentPath.split("/").pop();
      if (last) {
        var dot = last.lastIndexOf(".");
        base = dot > 0 ? last.slice(0, dot) : last;
      }
    }
    base = (base || "export").trim() || "export";
    return base + ".docx";
  }

  /**
   * Comme « Enregistrer sous » pour un Blob (ex. .docx).
   * @returns {Promise<{ok?: boolean, cancelled?: boolean, error?: boolean, needsFallback?: boolean}>}
   */
  async function saveBlobWithNativePicker(blob, suggestedName) {
    if (typeof window.showSaveFilePicker !== "function") {
      return { needsFallback: true };
    }
    try {
      var handle = await window.showSaveFilePicker({
        suggestedName: suggestedName,
        types: [
          {
            description: "Document Word",
            accept: {
              "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [
                ".docx",
              ],
            },
          },
        ],
      });
      var writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return { ok: true };
    } catch (e) {
      if (e && e.name === "AbortError") return { cancelled: true };
      setStatus(
        "Enregistrer sous (Word) : " + (e && e.message ? e.message : String(e)),
        "err"
      );
      return { error: true };
    }
  }

  function promptExportDocxName(suggested) {
    var name = window.prompt(
      "Nom du fichier pour l’export Word (.docx)",
      suggested
    );
    if (!name || !name.trim()) return null;
    name = name.trim().replace(/\\/g, "/");
    if (name.includes("..")) {
      alert("Nom de fichier invalide.");
      return null;
    }
    var base = name.indexOf("/") !== -1 ? name.replace(/^.*\//, "") : name;
    if (!base.toLowerCase().endsWith(".docx")) {
      var stem = base.replace(/\.[^.]+$/, "");
      base = (stem || base || "export") + ".docx";
    }
    return base;
  }

  async function exportDocx() {
    var suggested = exportDocxFilename();
    setStatus("Préparation du fichier Word…");
    if (btnExportDocx) btnExportDocx.disabled = true;
    try {
      var r = await fetch("/api/export/docx", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: editor.value, filename: suggested }),
      });
      if (!r.ok) {
        var err = {};
        try {
          err = await r.json();
        } catch (eJson) {}
        var msg = "Échec de l’export Word.";
        if (typeof err.detail === "string") msg = err.detail;
        setStatus(msg, "err");
        return;
      }
      var blob = await r.blob();
      var result = await saveBlobWithNativePicker(blob, suggested);
      if (result.cancelled) {
        setStatus("Export annulé.", "err");
        return;
      }
      if (result.error) return;
      if (result.ok) {
        setStatus("Document Word enregistré à l’emplacement choisi.", "ok");
        setTimeout(function () {
          setStatus("");
        }, 3500);
        return;
      }
      var downloadName = promptExportDocxName(suggested);
      if (!downloadName) {
        setStatus("Export annulé.", "err");
        return;
      }
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = downloadName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setStatus(
        "Téléchargement lancé (nom du fichier : " + downloadName + ").",
        "ok"
      );
      setTimeout(function () {
        setStatus("");
      }, 3000);
    } catch (e) {
      setStatus("Impossible de joindre le serveur pour l’export.", "err");
    } finally {
      if (btnExportDocx) btnExportDocx.disabled = false;
    }
  }

  editor.addEventListener("input", function () {
    dirty = true;
    updateToolbar();
    refreshMistralHintLength();
  });

  btnSave.addEventListener("click", function () {
    saveFile();
  });
  if (btnSaveAs) {
    btnSaveAs.addEventListener("click", function () {
      saveAs();
    });
  }
  if (btnExportDocx) {
    btnExportDocx.addEventListener("click", function () {
      exportDocx();
    });
  }

  btnNew.addEventListener("click", function () {
    var name = window.prompt("Nom du fichier (ex. : notes.txt)", "");
    if (!name || !name.trim()) return;
    var path = name.trim().replace(/\\/g, "/");
    if (path.includes("..")) {
      alert("Nom de fichier invalide.");
      return;
    }
    currentPath = path;
    editor.value = "";
    dirty = true;
    contentBeforeClean = null;
    setStatus("Nouveau fichier — enregistrez pour le créer sur le disque.");
    updateToolbar();
    loadFiles();
  });

  btnApplyClean.addEventListener("click", async function () {
    setStatus("Application…");
    var payload = { content: editor.value, steps: stepsToPayload() };
    try {
      var r = await fetch("/api/transform", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      var data = await r.json();
      if (!r.ok) {
        var msg = "Erreur";
        if (typeof data.detail === "string") msg = data.detail;
        else if (Array.isArray(data.detail)) msg = data.detail.map(function (x) { return x.msg || x; }).join(" ; ");
        setStatus(msg, "err");
        return;
      }
      contentBeforeClean = editor.value;
      editor.value = data.content;
      dirty = true;
      setStatus("Nettoyage appliqué. Enregistrez si besoin.", "ok");
      updateToolbar();
    } catch (e) {
      setStatus("Impossible de joindre le serveur.", "err");
    }
  });

  btnUndoClean.addEventListener("click", function () {
    if (contentBeforeClean === null) return;
    editor.value = contentBeforeClean;
    contentBeforeClean = null;
    dirty = true;
    setStatus("Texte restauré avant la dernière action.");
    updateToolbar();
  });

  function mistralModelSave() {
    try {
      localStorage.setItem(MISTRAL_LS_MODEL, mistralModelEl.value.trim());
    } catch (e) {}
  }

  function refreshMistralHintLength() {
    var n = editor.value.length;
    if (!mistralLengthEl) return;
    if (n > MISTRAL_MAX_CHARS) {
      mistralLengthEl.textContent = n + " caractères — dépasse la limite ( " + MISTRAL_MAX_CHARS + " ) : raccourcis ou découpez le texte.";
      mistralLengthEl.style.color = "var(--danger)";
    } else {
      mistralLengthEl.textContent = n + " caractères (limite " + MISTRAL_MAX_CHARS + " pour l’appel IA).";
      mistralLengthEl.style.color = "";
    }
  }

  async function refreshMistralStatus() {
    if (!mistralStatusEl) return;
    mistralStatusEl.textContent = "Vérification…";
    mistralStatusEl.className = "mistral-status wait";
    try {
      var r = await fetch("/api/mistral/status");
      var d = await r.json();
      if (typeof d.max_chars === "number" && d.max_chars > 0) {
        MISTRAL_MAX_CHARS = d.max_chars;
        refreshMistralHintLength();
      }
      if (d.configured) {
        var line = "Clé API configurée. Modèle par défaut : " + (d.default_model || "") + ". Limite texte IA : " + (d.max_chars || MISTRAL_MAX_CHARS) + " car.";
        if (d.max_chars_from_env) {
          line += " (valeur imposée par MISTRAL_MAX_INPUT_CHARS sur le serveur.)";
        }
        mistralStatusEl.textContent = line;
        mistralStatusEl.className = "mistral-status ok";
      } else {
        mistralStatusEl.textContent = "MISTRAL_API_KEY absente — définissez la variable d’environnement et redémarrez uvicorn.";
        mistralStatusEl.className = "mistral-status err";
      }
    } catch (e) {
      mistralStatusEl.textContent = "Impossible de joindre l’outil de statut.";
      mistralStatusEl.className = "mistral-status err";
    }
  }

  if (mistralModelEl) {
    try {
      var savedM = localStorage.getItem(MISTRAL_LS_MODEL);
      if (savedM) mistralModelEl.value = savedM;
    } catch (e) {}
    mistralModelEl.addEventListener("change", mistralModelSave);
    mistralModelEl.addEventListener("blur", mistralModelSave);
  }

  function parseApiError(data, fallback) {
    if (typeof data.detail === "string") return data.detail;
    if (Array.isArray(data.detail)) {
      return data.detail.map(function (x) { return x.msg || x; }).join(" ; ");
    }
    return fallback || "Erreur";
  }

  function validateRuleFlags(flags) {
    var f = (flags || "").trim();
    if (!f) return { ok: true, value: "" };
    if (!/^[ims]+$/.test(f)) {
      return { ok: false, message: "Drapeaux invalides : utilisez uniquement i, m ou s." };
    }
    return { ok: true, value: f };
  }

  function validateRuleName(name, rules) {
    var n = (name || "").trim();
    if (!n) return { ok: false, message: "Le nom de la règle est obligatoire." };
    if (n.length > 120) return { ok: false, message: "Nom trop long (120 caractères max)." };
    if (!/^[A-Za-z0-9._-]+$/.test(n)) {
      return { ok: false, message: "Nom invalide : lettres, chiffres, point, tiret et souligné uniquement." };
    }
    var exists = (rules || rulesLibrary).some(function (r) { return r.name === n; });
    return { ok: true, value: n, exists: exists };
  }

  function resetRuleFormTest() {
    ruleFormTestedOk = false;
    if (btnRuleSave) btnRuleSave.disabled = true;
    if (ruleTestResultEl) {
      ruleTestResultEl.textContent = "";
      ruleTestResultEl.className = "rule-test-result";
      ruleTestResultEl.innerHTML = "";
    }
  }

  function getRuleFormType() {
    var t = ruleTypeEl ? ruleTypeEl.value : "regex";
    return t === "python" ? "python" : "regex";
  }

  function updateRuleFormTypeVisibility() {
    var isPython = getRuleFormType() === "python";
    if (ruleRegexFieldsEl) ruleRegexFieldsEl.classList.toggle("hidden", isPython);
    if (rulePythonFieldsEl) rulePythonFieldsEl.classList.toggle("hidden", !isPython);
  }

  function getRuleFormData() {
    var type = getRuleFormType();
    return {
      name: ruleNameEl ? ruleNameEl.value.trim() : "",
      type: type,
      regex: ruleRegexEl ? ruleRegexEl.value : "",
      replacement: ruleReplacementEl ? ruleReplacementEl.value : "",
      flags: ruleFlagsEl ? ruleFlagsEl.value.trim() : "",
      python_code: rulePythonCodeEl ? rulePythonCodeEl.value : "",
      description: ruleDescriptionEl ? ruleDescriptionEl.value.trim() : "",
    };
  }

  async function testRegexOnText(regex, replacement, flags, text) {
    var r = await fetch("/api/transform", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content: text,
        steps: [{
          kind: "regex_replace",
          pattern: regex,
          replacement: replacement != null ? replacement : "",
          flags: flags || "",
        }],
      }),
    });
    var data = await r.json();
    if (!r.ok) {
      throw new Error(parseApiError(data, "Regex invalide ou erreur serveur."));
    }
    return data.content;
  }

  async function testPythonOnText(pythonCode, text) {
    var r = await fetch("/api/transform/python", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content: text,
        python_code: pythonCode,
      }),
    });
    var data = await r.json();
    if (!r.ok) {
      throw new Error(parseApiError(data, "Script Python invalide ou erreur serveur."));
    }
    return data.content;
  }

  async function applyRuleByName(name, text) {
    var r = await fetch("/api/apply-rule/" + encodeURIComponent(name), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: text }),
    });
    var data = await r.json();
    if (!r.ok) {
      throw new Error(parseApiError(data, "Application de la règle impossible."));
    }
    return data.content;
  }

  async function applyRuleTransform(rule, text) {
    if (rule.name) {
      return applyRuleByName(rule.name, text);
    }
    var ruleType = rule.type || "regex";
    if (ruleType === "python") {
      return testPythonOnText(rule.python_code, text);
    }
    return testRegexOnText(rule.regex, rule.replacement, rule.flags, text);
  }

  function showRuleTestResult(ok, message, preview) {
    if (!ruleTestResultEl) return;
    ruleTestResultEl.className = "rule-test-result" + (ok ? " ok" : " err");
    ruleTestResultEl.innerHTML = "";
    var msg = document.createElement("div");
    msg.textContent = message;
    ruleTestResultEl.appendChild(msg);
    if (preview != null) {
      var pre = document.createElement("pre");
      pre.className = "rule-test-preview";
      pre.textContent = preview;
      ruleTestResultEl.appendChild(pre);
    }
  }

  function ruleToStep(rule) {
    return {
      kind: "regex_replace",
      note: rule.description || ("Librairie : " + rule.name),
      pattern: rule.regex,
      replacement: rule.replacement != null ? rule.replacement : "",
      flags: rule.flags || "",
      open_char: "(",
      close_char: ")",
    };
  }

  function addRuleAsStep(rule) {
    if ((rule.type || "regex") !== "regex") {
      setStatus("Seules les règles regex peuvent être ajoutées comme étape.", "err");
      return;
    }
    steps.push(ruleToStep(rule));
    saveStepsToStorage(steps);
    renderSteps();
    setStatus("Étape ajoutée depuis la règle « " + rule.name + " ».", "ok");
    setTimeout(function () { setStatus(""); }, 2500);
  }

  async function applyRuleToEditor(rule) {
    setStatus("Application de la règle « " + rule.name + " »…");
    try {
      var result = await applyRuleTransform(rule, editor.value);
      contentBeforeClean = editor.value;
      editor.value = result;
      dirty = true;
      setStatus("Règle « " + rule.name + " » appliquée.", "ok");
      updateToolbar();
      refreshMistralHintLength();
    } catch (e) {
      setStatus(e.message || String(e), "err");
    }
  }

  function renderRulesList() {
    if (!rulesListEl) return;
    rulesListEl.innerHTML = "";
    if (!rulesLibrary.length) {
      var empty = document.createElement("li");
      empty.className = "rules-hint";
      empty.textContent = "Aucune règle enregistrée.";
      rulesListEl.appendChild(empty);
      return;
    }
    rulesLibrary.forEach(function (rule) {
      var li = document.createElement("li");
      li.className = "rule-item";

      var head = document.createElement("div");
      head.className = "rule-item-head";
      var nameEl = document.createElement("span");
      nameEl.className = "rule-item-name";
      nameEl.textContent = rule.name;
      head.appendChild(nameEl);
      var badge = document.createElement("span");
      badge.className = "rule-type-badge";
      badge.textContent = rule.type || "regex";
      head.appendChild(badge);
      li.appendChild(head);

      if (rule.description) {
        var desc = document.createElement("p");
        desc.className = "rule-item-desc";
        desc.textContent = rule.description;
        li.appendChild(desc);
      }

      var meta = document.createElement("p");
      meta.className = "rule-item-meta";
      if ((rule.type || "regex") === "python") {
        var codePreview = (rule.python_code || "").split("\n")[0];
        meta.textContent = "Python : " + (codePreview || "(script vide)");
      } else {
        meta.textContent = "/" + (rule.regex || "") + "/" + (rule.flags || "") +
          (rule.replacement ? " → « " + rule.replacement + " »" : " → (suppression)");
      }
      li.appendChild(meta);

      var actions = document.createElement("div");
      actions.className = "rule-item-actions";

      if ((rule.type || "regex") === "regex") {
        var btnStep = document.createElement("button");
        btnStep.type = "button";
        btnStep.className = "btn secondary-inline";
        btnStep.textContent = "+ Étape";
        btnStep.addEventListener("click", function () { addRuleAsStep(rule); });
        actions.appendChild(btnStep);
      }

      var btnApply = document.createElement("button");
      btnApply.type = "button";
      btnApply.className = "btn secondary-inline";
      btnApply.textContent = "Appliquer";
      btnApply.addEventListener("click", function () { applyRuleToEditor(rule); });
      actions.appendChild(btnApply);

      var btnDel = document.createElement("button");
      btnDel.type = "button";
      btnDel.className = "btn secondary-inline";
      btnDel.textContent = "Supprimer";
      btnDel.addEventListener("click", function () { deleteRuleFromLibrary(rule.name); });
      actions.appendChild(btnDel);

      li.appendChild(actions);
      rulesListEl.appendChild(li);
    });
  }

  async function loadRulesLibrary() {
    try {
      var r = await fetch("/api/rules");
      var data = await r.json();
      rulesLibrary = Array.isArray(data.rules) ? data.rules : [];
      renderRulesList();
    } catch (e) {
      if (rulesListEl) {
        rulesListEl.innerHTML = "";
        var err = document.createElement("li");
        err.className = "rules-hint";
        err.style.color = "var(--danger)";
        err.textContent = "Impossible de charger la librairie.";
        rulesListEl.appendChild(err);
      }
    }
  }

  async function deleteRuleFromLibrary(name) {
    if (!confirm("Supprimer la règle « " + name + " » ?")) return;
    try {
      var r = await fetch("/api/rules/" + encodeURIComponent(name), { method: "DELETE" });
      if (!r.ok) {
        var data = await r.json();
        setStatus(parseApiError(data, "Suppression impossible."), "err");
        return;
      }
      await loadRulesLibrary();
      if (ruleNameEl && ruleNameEl.value.trim() === name) resetRuleFormTest();
      setStatus("Règle supprimée.", "ok");
      setTimeout(function () { setStatus(""); }, 2000);
    } catch (e) {
      setStatus("Impossible de joindre le serveur.", "err");
    }
  }

  async function runRuleFormTest() {
    var form = getRuleFormData();
    var flagsCheck = { ok: true, value: "" };

    if (form.type === "regex") {
      if (!form.regex.trim()) {
        showRuleTestResult(false, "Le motif regex est obligatoire.");
        resetRuleFormTest();
        return;
      }
      flagsCheck = validateRuleFlags(form.flags);
      if (!flagsCheck.ok) {
        showRuleTestResult(false, flagsCheck.message);
        resetRuleFormTest();
        return;
      }
    } else if (!form.python_code.trim()) {
      showRuleTestResult(false, "Le script Python est obligatoire.");
      resetRuleFormTest();
      return;
    } else if (form.python_code.indexOf("def transform") === -1) {
      showRuleTestResult(false, "Le script doit définir une fonction transform(text: str) -> str.");
      resetRuleFormTest();
      return;
    }

    if (!editor.value.length) {
      showRuleTestResult(false, "Collez ou ouvrez du texte dans l’éditeur pour tester la règle.");
      resetRuleFormTest();
      return;
    }

    showRuleTestResult(false, "Test en cours…", null);
    if (ruleTestResultEl) ruleTestResultEl.className = "rule-test-result wait";
    if (btnRuleTest) btnRuleTest.disabled = true;

    try {
      var preview = form.type === "python"
        ? await testPythonOnText(form.python_code, editor.value)
        : await testRegexOnText(form.regex, form.replacement, flagsCheck.value, editor.value);
      ruleFormTestedOk = true;
      if (btnRuleSave) btnRuleSave.disabled = false;
      var previewSnippet = preview.length > 1200 ? preview.slice(0, 1200) + "\n…" : preview;
      showRuleTestResult(true, "Test réussi — vous pouvez enregistrer la règle.", previewSnippet);
    } catch (e) {
      ruleFormTestedOk = false;
      if (btnRuleSave) btnRuleSave.disabled = true;
      showRuleTestResult(false, e.message || String(e));
    } finally {
      if (btnRuleTest) btnRuleTest.disabled = false;
    }
  }

  async function saveRuleToLibrary() {
    if (!ruleFormTestedOk) {
      setStatus("Testez la règle sur le texte avant de l’enregistrer.", "err");
      return;
    }
    var form = getRuleFormData();
    var nameCheck = validateRuleName(form.name, rulesLibrary);
    if (!nameCheck.ok) {
      setStatus(nameCheck.message, "err");
      return;
    }
    var flagsCheck = { ok: true, value: "" };
    if (form.type === "regex") {
      if (!form.regex.trim()) {
        setStatus("Le motif regex est obligatoire.", "err");
        return;
      }
      flagsCheck = validateRuleFlags(form.flags);
      if (!flagsCheck.ok) {
        setStatus(flagsCheck.message, "err");
        return;
      }
    } else if (!form.python_code.trim()) {
      setStatus("Le script Python est obligatoire.", "err");
      return;
    }

    if (nameCheck.exists) {
      if (!confirm("Une règle nommée « " + form.name + " » existe déjà. La remplacer ?")) return;
      try {
        var delR = await fetch("/api/rules/" + encodeURIComponent(form.name), { method: "DELETE" });
        if (!delR.ok) {
          var delData = await delR.json();
          setStatus(parseApiError(delData, "Impossible de remplacer la règle."), "err");
          return;
        }
      } catch (e) {
        setStatus("Impossible de joindre le serveur.", "err");
        return;
      }
    }

    var payload = {
      name: nameCheck.value,
      type: form.type,
      description: form.description,
    };
    if (form.type === "regex") {
      payload.regex = form.regex;
      payload.replacement = form.replacement;
      payload.flags = flagsCheck.value;
    } else {
      payload.python_code = form.python_code;
    }

    try {
      var r = await fetch("/api/rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      var data = await r.json();
      if (!r.ok) {
        setStatus(parseApiError(data, "Enregistrement impossible."), "err");
        return;
      }
      await loadRulesLibrary();
      setStatus("Règle « " + payload.name + " » enregistrée.", "ok");
      resetRuleFormTest();
      setTimeout(function () { setStatus(""); }, 2500);
    } catch (e) {
      setStatus("Impossible de joindre le serveur.", "err");
    }
  }

  function renderGeneratedTransformationResult(data) {
    if (!regexGenResultEl) return;
    regexGenResultEl.classList.remove("hidden");
    regexGenResultEl.innerHTML = "";

    var isRegex = data.type === "regex";
    var isPython = data.type === "python";

    function field(label, value, isPre) {
      var wrap = document.createElement("div");
      wrap.className = "gen-field";
      var lab = document.createElement("span");
      lab.className = "gen-label";
      lab.textContent = label;
      wrap.appendChild(lab);
      var el = document.createElement(isPre ? "pre" : "code");
      el.textContent = value != null ? String(value) : "";
      wrap.appendChild(el);
      return wrap;
    }

    regexGenResultEl.appendChild(field("Type", data.type || "", false));
    if (data.name) regexGenResultEl.appendChild(field("Nom", data.name, false));
    if (data.description) regexGenResultEl.appendChild(field("Description", data.description, false));

    if (isRegex) {
      regexGenResultEl.appendChild(field("Motif", data.regex || "", false));
      regexGenResultEl.appendChild(field("Drapeaux", data.flags || "", false));
      regexGenResultEl.appendChild(field("Remplacement", data.replacement != null ? data.replacement : "", false));
    }

    if (isPython && data.python_code) {
      regexGenResultEl.appendChild(field("Script Python", data.python_code, true));
    }

    if (data.javascript_code) {
      regexGenResultEl.appendChild(field("JavaScript (équivalent)", data.javascript_code, true));
    }

    if (data.tested_output != null) {
      regexGenResultEl.appendChild(field("Aperçu (IA)", data.tested_output, true));
    }

    var actions = document.createElement("div");
    actions.className = "regex-gen-actions";

    if (isRegex && data.regex) {
      var btnStep = document.createElement("button");
      btnStep.type = "button";
      btnStep.className = "btn secondary-inline";
      btnStep.textContent = "+ Ajouter comme étape";
      btnStep.addEventListener("click", function () {
        addRuleAsStep({
          name: data.name || "generee",
          regex: data.regex,
          replacement: data.replacement || "",
          flags: data.flags || "",
          description: data.description || "Générée par IA",
        });
      });
      actions.appendChild(btnStep);

      var btnLib = document.createElement("button");
      btnLib.type = "button";
      btnLib.className = "btn secondary-inline";
      btnLib.textContent = "Préremplir la librairie";
      btnLib.addEventListener("click", function () {
        if (ruleNameEl && data.name) ruleNameEl.value = data.name;
        if (ruleTypeEl) ruleTypeEl.value = "regex";
        updateRuleFormTypeVisibility();
        if (ruleRegexEl) ruleRegexEl.value = data.regex || "";
        if (ruleReplacementEl) ruleReplacementEl.value = data.replacement != null ? data.replacement : "";
        if (ruleFlagsEl) ruleFlagsEl.value = data.flags || "";
        if (ruleDescriptionEl) ruleDescriptionEl.value = data.description || "Générée par IA";
        resetRuleFormTest();
        setStatus("Formulaire librairie prérempli — testez avant d’enregistrer.", "ok");
        setTimeout(function () { setStatus(""); }, 3500);
      });
      actions.appendChild(btnLib);

      var btnTestEditor = document.createElement("button");
      btnTestEditor.type = "button";
      btnTestEditor.className = "btn secondary-inline";
      btnTestEditor.textContent = "Tester sur l’éditeur";
      btnTestEditor.addEventListener("click", async function () {
        if (!editor.value.length) {
          setStatus("Aucun texte dans l’éditeur.", "err");
          return;
        }
        try {
          var out = await testRegexOnText(data.regex, data.replacement, data.flags, editor.value);
          contentBeforeClean = editor.value;
          editor.value = out;
          dirty = true;
          updateToolbar();
          refreshMistralHintLength();
          setStatus("Transformation regex appliquée (annulable).", "ok");
        } catch (e) {
          setStatus(e.message || String(e), "err");
        }
      });
      actions.appendChild(btnTestEditor);
    }

    if (isPython) {
      var btnLibPy = document.createElement("button");
      btnLibPy.type = "button";
      btnLibPy.className = "btn secondary-inline";
      btnLibPy.textContent = "Préremplir la librairie";
      btnLibPy.addEventListener("click", function () {
        if (ruleNameEl && data.name) ruleNameEl.value = data.name;
        if (ruleTypeEl) ruleTypeEl.value = "python";
        updateRuleFormTypeVisibility();
        if (rulePythonCodeEl) rulePythonCodeEl.value = data.python_code || "";
        if (ruleDescriptionEl) ruleDescriptionEl.value = data.description || "Générée par IA";
        resetRuleFormTest();
        setStatus("Formulaire librairie prérempli — testez avant d’enregistrer.", "ok");
        setTimeout(function () { setStatus(""); }, 3500);
      });
      actions.appendChild(btnLibPy);

      var btnTestPy = document.createElement("button");
      btnTestPy.type = "button";
      btnTestPy.className = "btn secondary-inline";
      btnTestPy.textContent = "Tester sur l’éditeur";
      btnTestPy.addEventListener("click", async function () {
        if (!editor.value.length) {
          setStatus("Aucun texte dans l’éditeur.", "err");
          return;
        }
        try {
          var outPy = await testPythonOnText(data.python_code, editor.value);
          contentBeforeClean = editor.value;
          editor.value = outPy;
          dirty = true;
          updateToolbar();
          refreshMistralHintLength();
          setStatus("Script Python appliqué (annulable).", "ok");
        } catch (e) {
          setStatus(e.message || String(e), "err");
        }
      });
      actions.appendChild(btnTestPy);
    }

    if (actions.childNodes.length) regexGenResultEl.appendChild(actions);
  }

  function validateGeneratedTransformation(data) {
    if (!data || !data.type) {
      return { ok: false, message: "Réponse IA incomplète (type manquant)." };
    }
    if (data.type === "regex") {
      if (!data.regex || typeof data.regex !== "string") {
        return { ok: false, message: "Réponse regex incomplète (motif manquant)." };
      }
    } else if (data.type === "python") {
      if (!data.python_code || typeof data.python_code !== "string") {
        return { ok: false, message: "Réponse Python incomplète (script manquant)." };
      }
    } else {
      return { ok: false, message: "Type de transformation inconnu : " + data.type };
    }
    return { ok: true };
  }

  async function generateTransformationWithMistral() {
    var instruction = regexGenInstructionEl ? regexGenInstructionEl.value.trim() : "";
    if (!instruction) {
      setStatus("Saisissez une consigne pour générer la transformation.", "err");
      return;
    }
    var sample = editor.value;
    if (sample.length > MISTRAL_MAX_CHARS) {
      setStatus("Texte exemple trop long (max " + MISTRAL_MAX_CHARS + " caractères).", "err");
      return;
    }

    var preferredType = regexGenTypeEl ? regexGenTypeEl.value : "";
    var payload = {
      instruction: instruction,
      text_example: sample,
      model: (mistralModelEl && mistralModelEl.value) ? mistralModelEl.value.trim() : "",
    };
    if (preferredType === "regex" || preferredType === "python") {
      payload.preferred_type = preferredType;
    }

    setStatus("Génération de la transformation…");
    if (btnGenerateRegex) btnGenerateRegex.disabled = true;
    if (regexGenResultEl) {
      regexGenResultEl.classList.add("hidden");
      regexGenResultEl.innerHTML = "";
    }

    try {
      var r = await fetch("/api/mistral/generate-transformation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      var data = await r.json();
      if (!r.ok) {
        setStatus(parseApiError(data, "Génération impossible."), "err");
        return;
      }
      var check = validateGeneratedTransformation(data);
      if (!check.ok) {
        setStatus(check.message, "err");
        return;
      }
      lastGeneratedTransformation = data;
      renderGeneratedTransformationResult(data);
      var typeLabel = data.type === "python" ? "Script Python" : "Regex";
      setStatus(typeLabel + " généré(e) — vérifiez l’aperçu avant utilisation.", "ok");
      setTimeout(function () { setStatus(""); }, 3000);
    } catch (e) {
      setStatus("Échec réseau ou serveur.", "err");
    } finally {
      if (btnGenerateRegex) btnGenerateRegex.disabled = false;
    }
  }

  [ruleNameEl, ruleRegexEl, ruleReplacementEl, ruleFlagsEl, rulePythonCodeEl, ruleDescriptionEl].forEach(function (el) {
    if (!el) return;
    el.addEventListener("input", resetRuleFormTest);
  });

  if (ruleTypeEl) {
    ruleTypeEl.addEventListener("change", function () {
      updateRuleFormTypeVisibility();
      resetRuleFormTest();
    });
  }
  updateRuleFormTypeVisibility();

  if (btnRuleTest) btnRuleTest.addEventListener("click", runRuleFormTest);
  if (btnRuleSave) btnRuleSave.addEventListener("click", saveRuleToLibrary);
  if (btnGenerateRegex) btnGenerateRegex.addEventListener("click", generateTransformationWithMistral);

  if (btnMistral) btnMistral.addEventListener("click", async function () {
    var instruction = (mistralInstructionEl && mistralInstructionEl.value) ? mistralInstructionEl.value.trim() : "";
    if (!instruction) {
      setStatus("Saisissez une consigne pour l’IA.", "err");
      return;
    }
    if (editor.value.length > MISTRAL_MAX_CHARS) {
      setStatus("Texte trop long pour l’IA (max " + MISTRAL_MAX_CHARS + " caractères).", "err");
      return;
    }
    setStatus("Appel Mistral en cours…");
    btnMistral.disabled = true;
    try {
      var r = await fetch("/api/mistral/clean", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          instruction: instruction,
          text: editor.value,
          model: (mistralModelEl && mistralModelEl.value) ? mistralModelEl.value.trim() : "",
        }),
      });
      var data = await r.json();
      if (!r.ok) {
        var msgG = "Erreur";
        if (typeof data.detail === "string") msgG = data.detail;
        else if (Array.isArray(data.detail)) msgG = data.detail.map(function (x) { return x.msg || x; }).join(" ; ");
        setStatus(msgG, "err");
        return;
      }
      contentBeforeClean = editor.value;
      editor.value = data.content;
      dirty = true;
      setStatus("Texte proposé par Mistral (" + (data.model || "") + "). Vérifiez et enregistrez si besoin.", "ok");
      updateToolbar();
      refreshMistralHintLength();
    } catch (e) {
      setStatus("Échec réseau ou serveur.", "err");
    } finally {
      if (btnMistral) btnMistral.disabled = false;
    }
  });

  document.addEventListener("keydown", function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key === "s") {
      e.preventDefault();
      if (e.shiftKey) {
        saveAs();
      } else if (dirty) {
        saveFile();
      }
    }
  });

  loadFiles();
  renderSteps();
  loadRulesLibrary();
  refreshMistralHintLength();
  refreshMistralStatus();
})();

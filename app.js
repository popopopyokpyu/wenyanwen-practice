(function () {
  "use strict";

  const STORAGE_KEY = "sd_zsb_wenyan_v1";
  const CIRCLED_NUMS = ["①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨", "⑩", "⑪", "⑫", "⑬", "⑭", "⑮"];
  const OPTION_KEYS = ["A", "B", "C", "D"];

  // 合并新考纲 13 篇课文数据
  const LESSONS = []
    .concat(window.WENYAN_DATA_PART1 || [])
    .concat(window.WENYAN_DATA_PART2 || [])
    .concat(window.WENYAN_DATA_PART3 || []);

  // 构建全局释义池（用于选择题智能干扰项）
  const ALL_WORDS_POOL = [];
  const ALL_QUESTIONS = [];
  const ALL_KEY_TRANS = [];
  const ALL_EXAMS = [];

  LESSONS.forEach((lesson) => {
    lesson._items = [];
    lesson._keyTrans = [];
    lesson._exams = [];

    lesson.questions.forEach((q) => {
      const blanks = [];
      let plainText = "";
      q.parts.forEach((p) => {
        if (typeof p === "string") {
          plainText += p;
        } else if (typeof p === "object" && p.w && p.a) {
          plainText += p.w;
          blanks.push({ w: p.w, a: p.a });
          ALL_WORDS_POOL.push({ w: p.w, a: p.a, lessonId: lesson.id });
        }
      });
      const item = {
        uid: `${lesson.id}_q_${q.num}`,
        type: "train",
        lessonId: lesson.id,
        lessonNum: lesson.lessonNum,
        lessonTitle: lesson.title,
        source: lesson.source,
        num: q.num,
        parts: q.parts,
        plainText,
        blanks,
        isKeyTrans: !!q.isKeyTrans,
        keyTransNote: q.keyTransNote || "",
        examYear: q.examYear || "",
        translation: q.translation
      };
      ALL_QUESTIONS.push(item);
      lesson._items.push(item);
      // 画横线且未标真题年份 -> 高频重点预测翻译（大概率考）
      if (item.isKeyTrans && !item.examYear) {
        ALL_KEY_TRANS.push(item);
        lesson._keyTrans.push(item);
      }
    });

    (lesson.exams || []).forEach((ex, eIdx) => {
      const exItem = {
        uid: `${lesson.id}_ex_${ex.year}_${eIdx}`,
        type: "exam",
        lessonId: lesson.id,
        lessonNum: lesson.lessonNum,
        lessonTitle: lesson.title,
        source: lesson.source,
        year: ex.year,
        text: ex.text,
        translation: ex.translation
      };
      ALL_EXAMS.push(exItem);
      lesson._exams.push(exItem);
    });
  });

  // 持久化状态
  const defaultStore = {
    preferredMode: "choice", // 'choice' | 'fill'
    settings: {
      autoNext: true,
      autoTrans: true,
      fontSize: "md" // 'sm' | 'md' | 'lg'
    },
    stats: {
      totalAttempts: 0,
      correctAttempts: 0
    },
    mastered: {}, // { uid: true }
    wrongBook: {} // { uid: true }
  };

  let store = loadStore();

  function loadStore() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return JSON.parse(JSON.stringify(defaultStore));
      const parsed = JSON.parse(raw);
      return {
        preferredMode: parsed.preferredMode || "choice",
        settings: Object.assign({}, defaultStore.settings, parsed.settings || {}),
        stats: Object.assign({}, defaultStore.stats, parsed.stats || {}),
        mastered: parsed.mastered || {},
        wrongBook: parsed.wrongBook || {}
      };
    } catch (e) {
      return JSON.parse(JSON.stringify(defaultStore));
    }
  }

  function saveStore() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    } catch (e) {
      // ignore quota errors
    }
  }

  // 当前会话状态
  const session = {
    view: "home", // 'home' | 'practice'
    scopeType: "lesson", // 'lesson' | 'all' | 'wrong' | 'exam'
    scopeLessonId: null,
    mode: store.preferredMode, // 'choice' | 'fill' | 'exam'
    shuffled: false,
    queue: [],
    index: 0,
    // 当前题目的交互状态
    activeBlankIdx: 0,
    blankResults: {}, // { blankIdx: { ok: boolean, revealed: boolean, userVal?: string } }
    choiceOptionsCache: {}, // { blankIdx: [{ text, isCorrect }] }
    choiceLocked: false,
    fillChecked: false,
    transVisible: false,
    autoNextTimer: null
  };

  // DOM 元素缓存
  const $ = (id) => document.getElementById(id);
  const el = {
    btnHome: $("btn-home"),
    topbarTitle: $("topbar-title"),
    btnFont: $("btn-font"),
    btnSettings: $("btn-settings"),
    viewHome: $("view-home"),
    viewPractice: $("view-practice"),
    practiceBottomBar: $("practice-bottom-bar"),
    statTotalQ: $("stat-total-q"),
    statTotalW: $("stat-total-w"),
    statTotalKt: $("stat-total-kt"),
    statTotalE: $("stat-total-e"),
    statPracticed: $("stat-practiced"),
    statAccuracy: $("stat-accuracy"),
    statWrong: $("stat-wrong"),
    keytransBtnCount: $("keytrans-btn-count"),
    wrongBtnCount: $("wrong-btn-count"),
    examBtnCount: $("exam-btn-count"),
    listHistory: $("list-history"),
    listZhuzi: $("list-zhuzi"),
    listQinhan: $("list-qinhan"),
    btnStartAllRandom: $("btn-start-all-random"),
    btnStartKeytrans: $("btn-start-keytrans"),
    btnStartWrong: $("btn-start-wrong"),
    btnStartExams: $("btn-start-exams"),
    practiceModeSwitch: $("practice-mode-switch"),
    practiceCounter: $("practice-counter"),
    btnShuffleToggle: $("btn-shuffle-toggle"),
    practiceProgressBar: $("practice-progress-bar"),
    qLessonBadge: $("q-lesson-badge"),
    qNumBadge: $("q-num-badge"),
    qPriorityBadge: $("q-priority-badge"),
    qNoteBanner: $("q-note-banner"),
    btnBookmarkWrong: $("btn-bookmark-wrong"),
    qSentence: $("q-sentence"),
    choicePanel: $("choice-panel"),
    choiceTargetWord: $("choice-target-word"),
    choiceWordProgress: $("choice-word-progress"),
    choiceOptions: $("choice-options"),
    choiceFeedback: $("choice-feedback"),
    fillPanel: $("fill-panel"),
    btnRevealAll: $("btn-reveal-all"),
    fillInputsList: $("fill-inputs-list"),
    examPanel: $("exam-panel"),
    examTextarea: $("exam-textarea"),
    examSelfEval: $("exam-self-eval"),
    translationBox: $("translation-box"),
    qTranslation: $("q-translation"),
    qKeyWords: $("q-key-words"),
    btnPrev: $("btn-prev"),
    btnToggleTrans: $("btn-toggle-trans"),
    btnPrimaryAction: $("btn-primary-action"),
    modalSettings: $("modal-settings"),
    btnCloseSettings: $("btn-close-settings"),
    optAutoNext: $("opt-auto-next"),
    optAutoTrans: $("opt-auto-trans"),
    btnClearWrong: $("btn-clear-wrong"),
    btnResetAll: $("btn-reset-all"),
    toast: $("toast")
  };

  let toastTimer = null;
  function showToast(msg) {
    el.toast.textContent = msg;
    el.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.toast.hidden = true;
    }, 1800);
  }

  // 字号应用
  function applyFontSize(size) {
    document.body.classList.remove("font-sm", "font-lg");
    if (size === "sm") document.body.classList.add("font-sm");
    if (size === "lg") document.body.classList.add("font-lg");
    store.settings.fontSize = size;
    document.querySelectorAll(".size-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.size === size);
    });
    saveStore();
  }

  // Fisher-Yates 洗牌
  function shuffleArr(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  // 提取释义核心词（用于模糊判分 & 避免选择题干扰项同义碰撞）
  function extractCoreMeanings(answer) {
    const cleaned = answer
      .replace(/[“”"'《》【】\[\]]/g, "")
      .replace(/通[一-龥]/g, (m) => m.slice(1) + ",")
      .replace(/同[一-龥]/g, (m) => m.slice(1) + ",")
      .replace(/（[^）]*）/g, (m) => "," + m.slice(1, -1) + ",")
      .replace(/\([^)]*\)/g, (m) => "," + m.slice(1, -1) + ",")
      .replace(/……|\.{2,}|此处指|这里指|指|可译为|翻译为|表示|表|用于/g, ",");

    return cleaned
      .split(/[，,、；;\/：\s]+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
  }

  function normalizeText(str) {
    return (str || "")
      .trim()
      .replace(/[，,。；;、！？!?：:“”"'（）()\s\.…]/g, "");
  }

  // 填空智能判分
  function checkFillAnswer(userInput, officialAnswer) {
    const normUser = normalizeText(userInput);
    if (!normUser) return false;
    const normOfficial = normalizeText(officialAnswer);
    if (normUser === normOfficial) return true;

    const cores = extractCoreMeanings(officialAnswer);
    for (const c of cores) {
      const nc = normalizeText(c);
      if (!nc) continue;
      if (normUser === nc) return true;
      // 如果核心词 >= 2字，允许双向包含（如用户输入"倒着"匹配"倒着生"，或"使受惊"匹配"使……受惊"）
      if (nc.length >= 2 && normUser.length >= 2) {
        if (nc.includes(normUser) || normUser.includes(nc)) return true;
      }
      // 单字释义精确匹配（例如答案是"给"、"不"、"到"、"穿"、"笑"）
      if (nc.length === 1 && normUser.length <= 2 && normUser.includes(nc)) {
        return true;
      }
    }
    return false;
  }

  // 为选择题生成 4 个选项（1正确 + 3高质量干扰项）
  function generateChoices(correctAnswer) {
    const correctCores = new Set(extractCoreMeanings(correctAnswer).map(normalizeText));
    const targetLen = correctAnswer.length;

    // 过滤掉与正确答案重复或核心词高度重叠的候选
    const candidates = [];
    const seen = new Set([normalizeText(correctAnswer)]);

    const shuffledPool = shuffleArr(ALL_WORDS_POOL);
    for (const item of shuffledPool) {
      const normA = normalizeText(item.a);
      if (!normA || seen.has(normA)) continue;

      const itemCores = extractCoreMeanings(item.a).map(normalizeText);
      const hasOverlap = itemCores.some((c) => c && correctCores.has(c));
      if (hasOverlap) continue;

      // 优先选择长度相近的干扰项
      const lenDiff = Math.abs(item.a.length - targetLen);
      candidates.push({ text: item.a, lenDiff });
      seen.add(normA);
      if (candidates.length >= 40) break;
    }

    candidates.sort((a, b) => a.lenDiff - b.lenDiff);
    const topPool = candidates.slice(0, 12);
    const distractors = shuffleArr(topPool).slice(0, 3).map((d) => ({
      text: d.text,
      isCorrect: false
    }));

    return shuffleArr([{ text: correctAnswer, isCorrect: true }].concat(distractors));
  }

  // 渲染首页
  function renderHome() {
    session.view = "home";
    el.viewHome.hidden = false;
    el.viewPractice.hidden = true;
    el.practiceBottomBar.hidden = true;
    el.btnHome.hidden = true;
    el.topbarTitle.textContent = "文言文刷题本";

    // 统计数据
    el.statTotalQ.textContent = ALL_QUESTIONS.length;
    el.statTotalW.textContent = ALL_WORDS_POOL.length;
    el.statTotalKt.textContent = ALL_KEY_TRANS.length;
    el.statTotalE.textContent = ALL_EXAMS.length;

    const practiced = store.stats.totalAttempts;
    el.statPracticed.textContent = practiced;
    el.statAccuracy.textContent =
      practiced > 0 ? Math.round((store.stats.correctAttempts / practiced) * 100) + "%" : "--";

    const wrongCount = Object.keys(store.wrongBook).length;
    el.statWrong.textContent = wrongCount;
    el.keytransBtnCount.textContent = ALL_KEY_TRANS.length;
    el.wrongBtnCount.textContent = wrongCount;
    el.examBtnCount.textContent = ALL_EXAMS.length;

    // 模式高亮
    document.querySelectorAll(".mode-tab").forEach((tab) => {
      tab.classList.toggle("active", tab.dataset.mode === store.preferredMode);
    });

    // 渲染篇目列表
    el.listHistory.innerHTML = "";
    el.listZhuzi.innerHTML = "";
    el.listQinhan.innerHTML = "";

    LESSONS.forEach((lesson) => {
      const total = lesson._items.length;
      const done = lesson._items.filter((it) => store.mastered[it.uid]).length;
      const pct = total > 0 ? Math.round((done / total) * 100) : 0;
      const ktCount = (lesson._keyTrans || []).length;
      const ktPill = ktCount > 0 ? `<span class="lesson-key-pill">🔥重点译${ktCount}</span>` : "";

      const card = document.createElement("button");
      card.className = "lesson-card";
      card.innerHTML = `
        <div class="lesson-card-top">
          <div>
            <span class="lesson-num-pill">第 ${lesson.lessonNum} 课</span>${ktPill}
          </div>
          <span class="lesson-source">${lesson.source}</span>
        </div>
        <div class="lesson-title">${lesson.title}</div>
        <div class="lesson-meta">
          <span>${total} 句训练 · ${(lesson.exams || []).length} 真题</span>
          <span>已掌握 ${done}/${total}</span>
        </div>
        <div class="lesson-bar">
          <div class="lesson-bar-fill" style="width:${pct}%"></div>
        </div>
      `;
      card.addEventListener("click", () => {
        startPractice({
          scopeType: "lesson",
          scopeLessonId: lesson.id,
          mode: store.preferredMode,
          shuffled: false
        });
      });

      if (lesson.category === "历史散文") {
        el.listHistory.appendChild(card);
      } else if (lesson.category === "秦汉散文") {
        el.listQinhan.appendChild(card);
      } else {
        el.listZhuzi.appendChild(card);
      }
    });
  }

  // 启动练习
  function startPractice({ scopeType, scopeLessonId = null, mode, shuffled = false }) {
    clearTimeout(session.autoNextTimer);
    session.scopeType = scopeType;
    session.scopeLessonId = scopeLessonId;
    session.mode = mode;
    session.shuffled = shuffled;

    buildQueue();

    if (session.queue.length === 0) {
      if (scopeType === "wrong") {
        showToast("错题本目前是空的，太棒了！");
      } else {
        showToast("当前范围暂无题目");
      }
      return;
    }

    session.view = "practice";
    session.index = 0;
    el.viewHome.hidden = true;
    el.viewPractice.hidden = false;
    el.practiceBottomBar.hidden = false;
    el.btnHome.hidden = false;

    updateTopbarForSession();
    loadCurrentQuestion();
  }

  function buildQueue() {
    let items = [];
    if (session.mode === "exam") {
      if (session.scopeType === "lesson" && session.scopeLessonId) {
        const lesson = LESSONS.find((l) => l.id === session.scopeLessonId);
        items = lesson ? (lesson._exams || []).slice() : [];
      } else if (session.scopeType === "wrong") {
        items = ALL_EXAMS.filter((ex) => store.wrongBook[ex.uid]);
      } else {
        items = ALL_EXAMS.slice();
      }
    } else if (session.mode === "keytrans") {
      if (session.scopeType === "lesson" && session.scopeLessonId) {
        const lesson = LESSONS.find((l) => l.id === session.scopeLessonId);
        items = lesson ? (lesson._keyTrans || []).slice() : [];
      } else if (session.scopeType === "wrong") {
        items = ALL_KEY_TRANS.filter((q) => store.wrongBook[q.uid]);
      } else {
        items = ALL_KEY_TRANS.slice();
      }
    } else {
      if (session.scopeType === "lesson" && session.scopeLessonId) {
        const lesson = LESSONS.find((l) => l.id === session.scopeLessonId);
        items = lesson ? (lesson._items || []).slice() : [];
      } else if (session.scopeType === "wrong") {
        items = ALL_QUESTIONS.filter((q) => store.wrongBook[q.uid]);
      } else if (session.scopeType === "keytrans") {
        items = ALL_KEY_TRANS.slice();
      } else {
        items = ALL_QUESTIONS.slice();
      }
    }

    session.queue = session.shuffled ? shuffleArr(items) : items;
  }

  function updateTopbarForSession() {
    if (session.scopeType === "lesson") {
      const lesson = LESSONS.find((l) => l.id === session.scopeLessonId);
      el.topbarTitle.textContent = lesson ? lesson.title : "篇目练习";
    } else if (session.scopeType === "wrong") {
      el.topbarTitle.textContent = "错题本重练";
    } else if (session.scopeType === "keytrans") {
      el.topbarTitle.textContent = "重点翻译预测";
    } else if (session.scopeType === "exam") {
      el.topbarTitle.textContent = "历年真题 · 低频";
    } else {
      el.topbarTitle.textContent = "全部 13 篇混刷";
    }

    // 同步顶部模式切换按钮
    el.practiceModeSwitch.querySelectorAll(".seg-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.mode === session.mode);
    });

    el.btnShuffleToggle.textContent = session.shuffled ? "随机" : "顺序";
    el.btnShuffleToggle.classList.toggle("active", session.shuffled);
  }

  function loadCurrentQuestion() {
    clearTimeout(session.autoNextTimer);
    const item = session.queue[session.index];
    if (!item) return;

    session.activeBlankIdx = 0;
    session.blankResults = {};
    session.choiceOptionsCache = {};
    session.choiceLocked = false;
    session.fillChecked = false;
    session.transVisible = false;

    // 顶部进度
    const total = session.queue.length;
    el.practiceCounter.textContent = `${session.index + 1} / ${total}`;
    el.practiceProgressBar.style.width = `${Math.round(((session.index + 1) / total) * 100)}%`;

    // 标签
    el.qLessonBadge.textContent = `第 ${item.lessonNum} 课 · ${item.lessonTitle}`;
    el.qNumBadge.textContent = item.type === "exam" ? `${item.year} 真题` : `题 ${item.num}`;

    // 高频重点翻译 / 真题低频 徽章与提示条
    const isPastExam = item.type === "exam" || !!item.examYear;
    const isHighProbKey = !isPastExam && !!item.isKeyTrans;

    el.qSentence.classList.toggle("is-key-trans", isHighProbKey);
    el.qSentence.classList.toggle("is-exam-low", isPastExam);

    if (isHighProbKey) {
      el.qPriorityBadge.hidden = false;
      el.qPriorityBadge.className = "priority-badge badge-key-trans";
      el.qPriorityBadge.textContent = "🔥 重点翻译 · 大概率考";
    } else if (isPastExam) {
      const yr = item.year || item.examYear;
      el.qPriorityBadge.hidden = false;
      el.qPriorityBadge.className = "priority-badge badge-exam-low";
      el.qPriorityBadge.textContent = `📌 ${yr}真题 · 大概率不考`;
    } else {
      el.qPriorityBadge.hidden = true;
    }

    if (isHighProbKey && item.keyTransNote) {
      el.qNoteBanner.hidden = false;
      el.qNoteBanner.className = "q-note-banner note-key";
      el.qNoteBanner.textContent = item.keyTransNote;
    } else if (session.mode === "exam" || (isPastExam && session.mode !== "choice" && session.mode !== "fill")) {
      el.qNoteBanner.hidden = false;
      el.qNoteBanner.className = "q-note-banner note-low";
      el.qNoteBanner.textContent = "提示：标年份句子为历年真题，原句再考概率较低；可优先攻克「重点翻译」未考画横线句。";
    } else {
      el.qNoteBanner.hidden = true;
    }

    updateBookmarkBtn(item.uid);

    // 译文区重置
    el.qTranslation.textContent = item.translation || "";
    if (session.mode === "keytrans" && item.blanks && item.blanks.length > 0) {
      el.qKeyWords.hidden = false;
      el.qKeyWords.innerHTML =
        "<strong>重点字词：</strong>" +
        item.blanks.map((b) => `<strong>${escapeHtml(b.w)}</strong>（${escapeHtml(b.a)}）`).join("；");
    } else {
      el.qKeyWords.hidden = true;
      el.qKeyWords.innerHTML = "";
    }
    el.translationBox.hidden = true;
    el.btnToggleTrans.textContent = "译文";

    // 上一题按钮状态
    el.btnPrev.disabled = session.index === 0;

    // 切换面板
    const isTransMode = session.mode === "exam" || session.mode === "keytrans";
    el.choicePanel.hidden = session.mode !== "choice";
    el.fillPanel.hidden = session.mode !== "fill";
    el.examPanel.hidden = !isTransMode;

    if (isTransMode) {
      renderExamQuestion(item);
    } else if (session.mode === "choice") {
      renderSentence(item);
      renderChoicePanel(item);
    } else {
      renderSentence(item);
      renderFillPanel(item);
    }

    updatePrimaryActionBtn();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function updateBookmarkBtn(uid) {
    const isSaved = !!store.wrongBook[uid];
    el.btnBookmarkWrong.classList.toggle("saved", isSaved);
    el.btnBookmarkWrong.textContent = isSaved ? "★ 已在错题本" : "☆ 收藏错题";
  }

  // 渲染文言文原句（含编号与高亮）
  function renderSentence(item) {
    if (item.type === "exam") {
      el.qSentence.textContent = item.text;
      return;
    }

    let blankIdx = 0;
    const html = item.parts
      .map((part) => {
        if (typeof part === "string") {
          return escapeHtml(part);
        }
        const idx = blankIdx++;
        const numChar = CIRCLED_NUMS[idx] || `(${idx + 1})`;
        const res = session.blankResults[idx];
        const isActive = session.mode === "choice" && idx === session.activeBlankIdx;

        let chipClass = "word-chip";
        if (isActive) chipClass += " active";
        if (res && res.revealed) {
          chipClass += res.ok ? " done-ok" : " done-err";
        }

        let ansHtml = "";
        if (res && res.revealed) {
          ansHtml = `<span class="inline-ans ${res.ok ? "ok" : ""}">${escapeHtml(part.a)}</span>`;
        } else if (session.mode === "fill") {
          const typed = res && res.userVal ? escapeHtml(res.userVal) : "____";
          ansHtml = `<span class="inline-ans" style="background:transparent;color:var(--ink-muted);padding:0 2px;">（${typed}）</span>`;
        }

        return `<span class="${chipClass}" data-blank-idx="${idx}"><span class="word-num">${numChar}</span><span class="word-text">${escapeHtml(part.w)}</span>${ansHtml}</span>`;
      })
      .join("");

    el.qSentence.innerHTML = html;

    // 点击句中的考点词，可快速聚焦该空
    el.qSentence.querySelectorAll(".word-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        const idx = Number(chip.dataset.blankIdx);
        if (session.mode === "choice") {
          clearTimeout(session.autoNextTimer);
          session.activeBlankIdx = idx;
          session.choiceLocked = !!(session.blankResults[idx] && session.blankResults[idx].revealed);
          renderSentence(item);
          renderChoicePanel(item);
        } else if (session.mode === "fill") {
          const input = el.fillInputsList.querySelector(`input[data-blank-idx="${idx}"]`);
          if (input) input.focus();
        }
      });
    });
  }

  // 渲染选择题面板
  function renderChoicePanel(item) {
    const blanks = item.blanks || [];
    if (blanks.length === 0) {
      el.choiceTargetWord.textContent = "本句无单字考点";
      el.choiceOptions.innerHTML = "";
      return;
    }

    const idx = session.activeBlankIdx;
    const blank = blanks[idx];
    const numChar = CIRCLED_NUMS[idx] || `(${idx + 1})`;

    el.choiceTargetWord.textContent = `${numChar} ${blank.w}`;
    el.choiceWordProgress.textContent = `第 ${idx + 1} / ${blanks.length} 空`;

    if (!session.choiceOptionsCache[idx]) {
      session.choiceOptionsCache[idx] = generateChoices(blank.a);
    }
    const options = session.choiceOptionsCache[idx];
    const existingRes = session.blankResults[idx];

    el.choiceOptions.innerHTML = "";
    el.choiceFeedback.hidden = true;

    options.forEach((opt, optIdx) => {
      const btn = document.createElement("button");
      btn.className = "choice-btn";
      btn.innerHTML = `<span class="choice-key">${OPTION_KEYS[optIdx]}</span><span>${escapeHtml(opt.text)}</span>`;

      if (existingRes && existingRes.revealed) {
        btn.disabled = true;
        if (opt.isCorrect) btn.classList.add("correct");
        else if (existingRes.chosenIdx === optIdx) btn.classList.add("wrong");
      }

      btn.addEventListener("click", () => handleChoiceSelect(item, idx, optIdx, opt));
      el.choiceOptions.appendChild(btn);
    });

    if (existingRes && existingRes.revealed) {
      showChoiceFeedback(existingRes.ok, blank.w, blank.a);
    }
  }

  function handleChoiceSelect(item, blankIdx, optIdx, opt) {
    if (session.blankResults[blankIdx] && session.blankResults[blankIdx].revealed) return;

    const isOk = opt.isCorrect;
    session.blankResults[blankIdx] = { ok: isOk, revealed: true, chosenIdx: optIdx };

    // 更新统计
    store.stats.totalAttempts += 1;
    if (isOk) {
      store.stats.correctAttempts += 1;
    } else {
      store.wrongBook[item.uid] = true;
      updateBookmarkBtn(item.uid);
    }

    // 检查整句是否全部做完
    const allDone = item.blanks.every((_, i) => session.blankResults[i] && session.blankResults[i].revealed);
    if (allDone) {
      const allOk = item.blanks.every((_, i) => session.blankResults[i] && session.blankResults[i].ok);
      if (allOk) {
        store.mastered[item.uid] = true;
      }
      if (store.settings.autoTrans) {
        setTranslationVisible(true);
      }
    }
    saveStore();

    renderSentence(item);
    renderChoicePanel(item);
    updatePrimaryActionBtn();

    // 自动跳到下一未做空
    if (isOk && store.settings.autoNext && !allDone) {
      const nextUnanswered = findNextUnansweredBlank(item, blankIdx);
      if (nextUnanswered !== -1) {
        session.autoNextTimer = setTimeout(() => {
          session.activeBlankIdx = nextUnanswered;
          renderSentence(item);
          renderChoicePanel(item);
        }, 550);
      }
    }
  }

  function findNextUnansweredBlank(item, fromIdx) {
    const n = item.blanks.length;
    for (let step = 1; step <= n; step++) {
      const candidate = (fromIdx + step) % n;
      if (!session.blankResults[candidate] || !session.blankResults[candidate].revealed) {
        return candidate;
      }
    }
    return -1;
  }

  function showChoiceFeedback(isOk, word, answer) {
    el.choiceFeedback.hidden = false;
    el.choiceFeedback.className = `feedback-banner ${isOk ? "ok" : "err"}`;
    el.choiceFeedback.innerHTML = isOk
      ? `<strong>✓ 回答正确！</strong> 「${escapeHtml(word)}」：${escapeHtml(answer)}`
      : `<strong>✕ 回答有误</strong>（已自动加入错题本）<br/>正确答案：「${escapeHtml(word)}」→ <strong>${escapeHtml(answer)}</strong>`;
  }

  // 渲染填空题面板
  function renderFillPanel(item) {
    el.fillInputsList.innerHTML = "";
    (item.blanks || []).forEach((blank, idx) => {
      const numChar = CIRCLED_NUMS[idx] || `(${idx + 1})`;
      const row = document.createElement("div");
      row.className = "fill-row";
      row.dataset.blankIdx = idx;

      row.innerHTML = `
        <div class="fill-row-main">
          <span class="fill-word-label">${numChar} ${escapeHtml(blank.w)}</span>
          <input type="text" class="fill-input" data-blank-idx="${idx}" placeholder="输入词义..." autocomplete="off" />
          <button type="button" class="fill-single-reveal" data-blank-idx="${idx}">看答案</button>
        </div>
        <div class="fill-answer-line" hidden>标准释义：<strong>${escapeHtml(blank.a)}</strong></div>
      `;

      const input = row.querySelector(".fill-input");
      const singleReveal = row.querySelector(".fill-single-reveal");

      input.addEventListener("input", () => {
        session.blankResults[idx] = Object.assign({}, session.blankResults[idx] || {}, {
          userVal: input.value
        });
        renderSentence(item);
      });

      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          const nextInput = el.fillInputsList.querySelector(`input[data-blank-idx="${idx + 1}"]`);
          if (nextInput) {
            nextInput.focus();
          } else {
            checkAllFillAnswers(item);
          }
        }
      });

      singleReveal.addEventListener("click", () => {
        revealSingleFill(item, idx, row);
      });

      el.fillInputsList.appendChild(row);
    });
  }

  function revealSingleFill(item, idx, row) {
    const blank = item.blanks[idx];
    const input = row.querySelector(".fill-input");
    const ansLine = row.querySelector(".fill-answer-line");
    const userVal = input.value;
    const isOk = userVal.trim() ? checkFillAnswer(userVal, blank.a) : false;

    session.blankResults[idx] = { ok: isOk, revealed: true, userVal };
    row.classList.remove("ok", "err");
    row.classList.add(isOk ? "ok" : "err");
    ansLine.hidden = false;
    renderSentence(item);
  }

  function checkAllFillAnswers(item, revealOnly = false) {
    if (session.fillChecked) return;
    session.fillChecked = true;

    let allOk = true;
    const rows = el.fillInputsList.querySelectorAll(".fill-row");

    rows.forEach((row, idx) => {
      const blank = item.blanks[idx];
      const input = row.querySelector(".fill-input");
      const ansLine = row.querySelector(".fill-answer-line");
      const userVal = input.value;
      const isOk = !revealOnly && checkFillAnswer(userVal, blank.a);

      session.blankResults[idx] = { ok: isOk, revealed: true, userVal };
      row.classList.remove("ok", "err");
      row.classList.add(isOk ? "ok" : "err");
      ansLine.hidden = false;
      input.readOnly = true;

      if (!revealOnly) {
        store.stats.totalAttempts += 1;
        if (isOk) store.stats.correctAttempts += 1;
        else allOk = false;
      } else {
        allOk = false;
      }
    });

    if (!revealOnly) {
      if (allOk) {
        store.mastered[item.uid] = true;
        showToast("全对！本句已标记掌握");
      } else {
        store.wrongBook[item.uid] = true;
        updateBookmarkBtn(item.uid);
        showToast("已核对，错空已收录至错题本");
      }
    } else {
      showToast("已展示全部标准释义");
    }

    if (store.settings.autoTrans) {
      setTranslationVisible(true);
    }

    saveStore();
    renderSentence(item);
    updatePrimaryActionBtn();
  }

  // 渲染历年真题 / 重点预测翻译面板
  function renderExamQuestion(item) {
    el.qSentence.textContent = item.type === "exam" ? item.text : item.plainText;
    el.examTextarea.value = "";
    el.examSelfEval.hidden = true;
  }

  function setTranslationVisible(visible) {
    session.transVisible = visible;
    el.translationBox.hidden = !visible;
    el.btnToggleTrans.textContent = visible ? "收起译文" : "译文";
    if ((session.mode === "exam" || session.mode === "keytrans") && visible) {
      el.examSelfEval.hidden = false;
    }
  }

  // 更新底部主按钮文案
  function updatePrimaryActionBtn() {
    const isLast = session.index >= session.queue.length - 1;
    const nextLabel = isLast ? "完成本轮" : "下一题";

    if (session.mode === "choice") {
      const item = session.queue[session.index];
      const allDone = (item.blanks || []).every(
        (_, i) => session.blankResults[i] && session.blankResults[i].revealed
      );
      if (allDone) {
        el.btnPrimaryAction.textContent = nextLabel;
      } else {
        const curDone = session.blankResults[session.activeBlankIdx] && session.blankResults[session.activeBlankIdx].revealed;
        el.btnPrimaryAction.textContent = curDone ? "下一考点" : nextLabel;
      }
    } else if (session.mode === "fill") {
      el.btnPrimaryAction.textContent = session.fillChecked ? nextLabel : "核对答案";
    } else {
      el.btnPrimaryAction.textContent = session.transVisible ? nextLabel : "查看参考译文";
    }
  }

  function goNextQuestion() {
    if (session.index < session.queue.length - 1) {
      session.index += 1;
      loadCurrentQuestion();
    } else {
      showToast("恭喜！本组题目已全部刷完");
      renderHome();
    }
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // 绑定所有事件
  function bindEvents() {
    // 首页模式切换
    document.querySelectorAll(".mode-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        store.preferredMode = tab.dataset.mode;
        saveStore();
        document.querySelectorAll(".mode-tab").forEach((t) => {
          t.classList.toggle("active", t === tab);
        });
      });
    });

    // 首页快捷入口
    el.btnStartAllRandom.addEventListener("click", () => {
      startPractice({ scopeType: "all", mode: store.preferredMode, shuffled: true });
    });

    el.btnStartKeytrans.addEventListener("click", () => {
      startPractice({ scopeType: "keytrans", mode: "keytrans", shuffled: false });
    });

    el.btnStartWrong.addEventListener("click", () => {
      startPractice({ scopeType: "wrong", mode: store.preferredMode, shuffled: false });
    });

    el.btnStartExams.addEventListener("click", () => {
      startPractice({ scopeType: "exam", mode: "exam", shuffled: false });
    });

    // 返回首页
    el.btnHome.addEventListener("click", () => {
      clearTimeout(session.autoNextTimer);
      renderHome();
    });

    // 顶部快捷字号切换
    el.btnFont.addEventListener("click", () => {
      const order = ["sm", "md", "lg"];
      const next = order[(order.indexOf(store.settings.fontSize) + 1) % order.length];
      applyFontSize(next);
      showToast(`字号：${next === "sm" ? "偏小" : next === "md" ? "标准" : "偏大"}`);
    });

    // 练习内模式切换
    el.practiceModeSwitch.querySelectorAll(".seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const newMode = btn.dataset.mode;
        if (newMode === session.mode) return;
        const prevMode = session.mode;
        const needRebuild =
          (prevMode === "exam") !== (newMode === "exam") ||
          (prevMode === "keytrans") !== (newMode === "keytrans");

        session.mode = newMode;
        if (newMode === "choice" || newMode === "fill") {
          store.preferredMode = newMode;
          saveStore();
        }
        if (needRebuild) {
          buildQueue();
          if (session.queue.length === 0) {
            const msg =
              newMode === "exam"
                ? "当前范围暂无真题"
                : newMode === "keytrans"
                  ? "本课暂无画横线重点预测翻译句"
                  : "当前范围暂无训练题";
            showToast(msg);
            session.mode = prevMode;
            buildQueue();
            return;
          }
          session.index = 0;
        }
        updateTopbarForSession();
        loadCurrentQuestion();
      });
    });

    // 顺序 / 随机切换
    el.btnShuffleToggle.addEventListener("click", () => {
      session.shuffled = !session.shuffled;
      buildQueue();
      session.index = 0;
      updateTopbarForSession();
      loadCurrentQuestion();
      showToast(session.shuffled ? "已切换为随机顺序" : "已恢复课文顺序");
    });

    // 收藏/取消错题
    el.btnBookmarkWrong.addEventListener("click", () => {
      const item = session.queue[session.index];
      if (!item) return;
      if (store.wrongBook[item.uid]) {
        delete store.wrongBook[item.uid];
        showToast("已移出错题本");
      } else {
        store.wrongBook[item.uid] = true;
        showToast("已加入错题本");
      }
      saveStore();
      updateBookmarkBtn(item.uid);
    });

    // 填空一键看答案
    el.btnRevealAll.addEventListener("click", () => {
      const item = session.queue[session.index];
      if (item) checkAllFillAnswers(item, true);
    });

    // 真题自评
    el.examSelfEval.querySelectorAll(".eval-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const item = session.queue[session.index];
        if (!item) return;
        if (btn.dataset.eval === "good") {
          store.mastered[item.uid] = true;
          delete store.wrongBook[item.uid];
          showToast("已标记掌握");
        } else {
          store.wrongBook[item.uid] = true;
          showToast("已加入错题本");
        }
        saveStore();
        updateBookmarkBtn(item.uid);
        goNextQuestion();
      });
    });

    // 底部栏按钮
    el.btnPrev.addEventListener("click", () => {
      if (session.index > 0) {
        session.index -= 1;
        loadCurrentQuestion();
      }
    });

    el.btnToggleTrans.addEventListener("click", () => {
      setTranslationVisible(!session.transVisible);
      updatePrimaryActionBtn();
    });

    el.btnPrimaryAction.addEventListener("click", () => {
      const item = session.queue[session.index];
      if (!item) return;

      if (session.mode === "fill") {
        if (!session.fillChecked) {
          checkAllFillAnswers(item, false);
        } else {
          goNextQuestion();
        }
      } else if (session.mode === "exam" || session.mode === "keytrans") {
        if (!session.transVisible) {
          setTranslationVisible(true);
          updatePrimaryActionBtn();
        } else {
          goNextQuestion();
        }
      } else {
        // choice mode
        const nextUnanswered = findNextUnansweredBlank(item, session.activeBlankIdx);
        const curDone = session.blankResults[session.activeBlankIdx] && session.blankResults[session.activeBlankIdx].revealed;
        if (curDone && nextUnanswered !== -1) {
          session.activeBlankIdx = nextUnanswered;
          renderSentence(item);
          renderChoicePanel(item);
          updatePrimaryActionBtn();
        } else {
          goNextQuestion();
        }
      }
    });

    // 设置弹窗
    el.btnSettings.addEventListener("click", () => {
      el.optAutoNext.checked = !!store.settings.autoNext;
      el.optAutoTrans.checked = !!store.settings.autoTrans;
      el.modalSettings.hidden = false;
    });

    el.btnCloseSettings.addEventListener("click", () => {
      el.modalSettings.hidden = true;
    });

    el.modalSettings.addEventListener("click", (e) => {
      if (e.target === el.modalSettings) el.modalSettings.hidden = true;
    });

    el.optAutoNext.addEventListener("change", () => {
      store.settings.autoNext = el.optAutoNext.checked;
      saveStore();
    });

    el.optAutoTrans.addEventListener("change", () => {
      store.settings.autoTrans = el.optAutoTrans.checked;
      saveStore();
    });

    document.querySelectorAll(".size-btn").forEach((btn) => {
      btn.addEventListener("click", () => applyFontSize(btn.dataset.size));
    });

    el.btnClearWrong.addEventListener("click", () => {
      if (confirm("确定清空错题本吗？")) {
        store.wrongBook = {};
        saveStore();
        el.modalSettings.hidden = true;
        showToast("错题本已清空");
        if (session.view === "home") renderHome();
        else updateBookmarkBtn(session.queue[session.index]?.uid);
      }
    });

    el.btnResetAll.addEventListener("click", () => {
      if (confirm("确定重置所有刷题记录、掌握进度和错题本吗？")) {
        store = JSON.parse(JSON.stringify(defaultStore));
        saveStore();
        applyFontSize(store.settings.fontSize);
        el.modalSettings.hidden = true;
        showToast("已重置全部记录");
        renderHome();
      }
    });
  }

  // 初始化
  applyFontSize(store.settings.fontSize);
  bindEvents();
  renderHome();
})();

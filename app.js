(function () {
  "use strict";

  const STORAGE_KEY = "sd_zsb_wenyan_v1";
  const CIRCLED_NUMS = ["①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨", "⑩", "⑪", "⑫", "⑬", "⑭", "⑮"];
  const OPTION_KEYS = ["A", "B", "C", "D"];

  // 合并新考纲 20 篇课文数据
  const LESSONS = []
    .concat(window.WENYAN_DATA_PART1 || [])
    .concat(window.WENYAN_DATA_PART2 || [])
    .concat(window.WENYAN_DATA_PART3 || [])
    .concat(window.WENYAN_DATA_PART4 || [])
    .concat(window.WENYAN_DATA_PART5 || []);

  // 构建全局数据池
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

  // 持久化状态（完全兼容已有 localStorage）
  const defaultStore = {
    preferredMode: "choice",
    settings: {
      autoNext: true,
      autoTrans: true,
      fontSize: "md",
      theme: "paper" // 'paper' | 'sepia' | 'dark'
    },
    stats: {
      totalAttempts: 0,
      correctAttempts: 0
    },
    mastered: {},
    wrongBook: {}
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

  // 会话状态
  const session = {
    view: "home", // 'home' | 'practice' | 'review'
    homeCat: "all",
    scopeType: "lesson", // 'lesson' | 'all' | 'wrong' | 'keytrans' | 'exam'
    scopeLessonId: null,
    mode: store.preferredMode, // 'choice' | 'fill' | 'keytrans' | 'exam'
    shuffled: false,
    queue: [],
    index: 0,
    activeBlankIdx: 0,
    blankResults: {},
    choiceOptionsCache: {},
    choiceLocked: false,
    fillChecked: false,
    transVisible: false,
    autoNextTimer: null,
    // 复习模式状态
    reviewLessonId: LESSONS[0] ? LESSONS[0].id : null,
    reviewFilter: "all", // 'all' | 'key' | 'noexam' | 'wrong'
    maskWords: false,
    maskTrans: false
  };

  const $ = (id) => document.getElementById(id);
  const el = {
    metaThemeColor: $("meta-theme-color"),
    btnHome: $("btn-home"),
    topbarTitle: $("topbar-title"),
    btnTheme: $("btn-theme"),
    themeIcon: $("theme-icon"),
    btnFont: $("btn-font"),
    btnSettings: $("btn-settings"),
    viewHome: $("view-home"),
    viewPractice: $("view-practice"),
    viewReview: $("view-review"),
    practiceBottomBar: $("practice-bottom-bar"),
    reviewBottomBar: $("review-bottom-bar"),
    statTotalQ: $("stat-total-q"),
    statTotalW: $("stat-total-w"),
    statMasteryPct: $("stat-mastery-pct"),
    heroRingFg: $("hero-ring-fg"),
    statPracticed: $("stat-practiced"),
    statAccuracy: $("stat-accuracy"),
    statWrong: $("stat-wrong"),
    keytransBtnCount: $("keytrans-btn-count"),
    wrongBtnCount: $("wrong-btn-count"),
    examBtnCount: $("exam-btn-count"),
    homeCatTabs: $("home-cat-tabs"),
    lessonListContainer: $("lesson-list-container"),
    btnStartAllRandom: $("btn-start-all-random"),
    btnStartReview: $("btn-start-review"),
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
    // 复习模式 DOM
    reviewLessonStrip: $("review-lesson-strip"),
    reviewFilterTabs: $("review-filter-tabs"),
    btnMaskWords: $("btn-mask-words"),
    btnMaskTrans: $("btn-mask-trans"),
    reviewCountMeta: $("review-count-meta"),
    reviewCardsList: $("review-cards-list"),
    reviewBarLesson: $("review-bar-lesson"),
    reviewBarProgress: $("review-bar-progress"),
    btnReviewToPractice: $("btn-review-to-practice"),
    // 设置弹窗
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

  // 主题切换
  function applyTheme(theme) {
    document.body.classList.remove("theme-sepia", "theme-dark");
    if (theme === "sepia") document.body.classList.add("theme-sepia");
    if (theme === "dark") document.body.classList.add("theme-dark");
    store.settings.theme = theme;

    const iconMap = { paper: "☀", sepia: "📜", dark: "☾" };
    const colorMap = { paper: "#F6F4EF", sepia: "#F2E9D8", dark: "#111214" };
    if (el.themeIcon) el.themeIcon.textContent = iconMap[theme] || "☀";
    if (el.metaThemeColor) el.metaThemeColor.setAttribute("content", colorMap[theme] || "#F6F4EF");

    document.querySelectorAll(".theme-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.theme === theme);
    });
    saveStore();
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

  function shuffleArr(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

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
      if (nc.length >= 2 && normUser.length >= 2) {
        if (nc.includes(normUser) || normUser.includes(nc)) return true;
      }
      if (nc.length === 1 && normUser.length <= 2 && normUser.includes(nc)) {
        return true;
      }
    }
    return false;
  }

  function generateChoices(correctAnswer) {
    const correctCores = new Set(extractCoreMeanings(correctAnswer).map(normalizeText));
    const targetLen = correctAnswer.length;
    const candidates = [];
    const seen = new Set([normalizeText(correctAnswer)]);

    const shuffledPool = shuffleArr(ALL_WORDS_POOL);
    for (const item of shuffledPool) {
      const normA = normalizeText(item.a);
      if (!normA || seen.has(normA)) continue;

      const itemCores = extractCoreMeanings(item.a).map(normalizeText);
      const hasOverlap = itemCores.some((c) => c && correctCores.has(c));
      if (hasOverlap) continue;

      candidates.push({ text: item.a, lenDiff: Math.abs(item.a.length - targetLen) });
      seen.add(normA);
      if (candidates.length >= 40) break;
    }

    candidates.sort((a, b) => a.lenDiff - b.lenDiff);
    const distractors = shuffleArr(candidates.slice(0, 12))
      .slice(0, 3)
      .map((d) => ({ text: d.text, isCorrect: false }));

    return shuffleArr([{ text: correctAnswer, isCorrect: true }].concat(distractors));
  }

  // ==================== 首页渲染 ====================
  function renderHome() {
    session.view = "home";
    el.viewHome.hidden = false;
    el.viewPractice.hidden = true;
    el.viewReview.hidden = true;
    el.practiceBottomBar.hidden = true;
    el.reviewBottomBar.hidden = true;
    el.btnHome.hidden = true;
    el.topbarTitle.textContent = "文言文精研";

    // Hero 统计与圆环
    el.statTotalQ.textContent = ALL_QUESTIONS.length;
    el.statTotalW.textContent = ALL_WORDS_POOL.length;

    const masteredCount = ALL_QUESTIONS.filter((q) => store.mastered[q.uid]).length;
    const masteryPct = ALL_QUESTIONS.length > 0 ? Math.round((masteredCount / ALL_QUESTIONS.length) * 100) : 0;
    el.statMasteryPct.textContent = masteryPct + "%";
    const circumference = 2 * Math.PI * 30;
    el.heroRingFg.style.strokeDashoffset = (circumference * (1 - masteryPct / 100)).toFixed(1);

    const practiced = store.stats.totalAttempts;
    el.statPracticed.textContent = practiced;
    el.statAccuracy.textContent =
      practiced > 0 ? Math.round((store.stats.correctAttempts / practiced) * 100) + "%" : "--";

    const wrongCount = Object.keys(store.wrongBook).length;
    el.statWrong.textContent = wrongCount;
    el.keytransBtnCount.textContent = ALL_KEY_TRANS.length;
    el.wrongBtnCount.textContent = wrongCount;
    el.examBtnCount.textContent = ALL_EXAMS.length;

    // 默认做题模式高亮
    document.querySelectorAll(".mode-tab").forEach((tab) => {
      tab.classList.toggle("active", tab.dataset.mode === store.preferredMode);
    });

    // 分类标签高亮
    el.homeCatTabs.querySelectorAll(".cat-tab").forEach((tab) => {
      tab.classList.toggle("active", tab.dataset.cat === session.homeCat);
    });

    renderLessonLibrary();
  }

  function renderLessonLibrary() {
    el.lessonListContainer.innerHTML = "";
    const filtered =
      session.homeCat === "all"
        ? LESSONS
        : LESSONS.filter((l) => l.category === session.homeCat);

    filtered.forEach((lesson) => {
      const total = lesson._items.length;
      const done = lesson._items.filter((it) => store.mastered[it.uid]).length;
      const pct = total > 0 ? Math.round((done / total) * 100) : 0;
      const ktCount = (lesson._keyTrans || []).length;
      const ktPill = ktCount > 0 ? `<span class="lesson-key-pill">🔥重点译 ${ktCount}</span>` : "";

      const card = document.createElement("div");
      card.className = "lesson-card";
      card.innerHTML = `
        <div class="lesson-card-top">
          <div class="lesson-badges-left">
            <span class="lesson-num-pill">第 ${lesson.lessonNum} 课</span>
            ${ktPill}
          </div>
          <span class="lesson-source">${lesson.source}</span>
        </div>
        <div class="lesson-title-row">
          <div class="lesson-title">${lesson.title}</div>
          <div class="lesson-actions-inline">
            <button type="button" class="lesson-mini-btn lesson-btn-review">复习</button>
            <button type="button" class="lesson-mini-btn lesson-btn-practice">刷题</button>
          </div>
        </div>
        <div class="lesson-meta">
          <span>${total} 句 · ${(lesson.exams || []).length} 真题</span>
          <span>掌握 ${done}/${total}</span>
        </div>
        <div class="lesson-bar">
          <div class="lesson-bar-fill" style="width:${pct}%"></div>
        </div>
      `;

      card.querySelector(".lesson-btn-review").addEventListener("click", (e) => {
        e.stopPropagation();
        startReview(lesson.id);
      });
      card.querySelector(".lesson-btn-practice").addEventListener("click", (e) => {
        e.stopPropagation();
        startPractice({
          scopeType: "lesson",
          scopeLessonId: lesson.id,
          mode: store.preferredMode,
          shuffled: false
        });
      });
      card.addEventListener("click", () => {
        startPractice({
          scopeType: "lesson",
          scopeLessonId: lesson.id,
          mode: store.preferredMode,
          shuffled: false
        });
      });

      el.lessonListContainer.appendChild(card);
    });
  }

  // ==================== 精读复习模式 ====================
  function startReview(lessonId) {
    clearTimeout(session.autoNextTimer);
    if (lessonId) session.reviewLessonId = lessonId;
    if (!session.reviewLessonId && LESSONS[0]) session.reviewLessonId = LESSONS[0].id;

    session.view = "review";
    el.viewHome.hidden = true;
    el.viewPractice.hidden = true;
    el.viewReview.hidden = false;
    el.practiceBottomBar.hidden = true;
    el.reviewBottomBar.hidden = false;
    el.btnHome.hidden = false;

    renderReviewView();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function renderReviewView() {
    const lesson = LESSONS.find((l) => l.id === session.reviewLessonId) || LESSONS[0];
    if (!lesson) return;

    el.topbarTitle.textContent = `复习 · ${lesson.title}`;

    // 渲染顶部横向篇目条
    el.reviewLessonStrip.innerHTML = "";
    LESSONS.forEach((l) => {
      const btn = document.createElement("button");
      btn.className = "r-lesson-pill" + (l.id === lesson.id ? " active" : "");
      btn.textContent = `${l.lessonNum}. ${l.title.replace("（节选）", "")}`;
      btn.addEventListener("click", () => {
        session.reviewLessonId = l.id;
        renderReviewView();
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
      el.reviewLessonStrip.appendChild(btn);
    });

    // 滚到激活的篇目按钮
    const activePill = el.reviewLessonStrip.querySelector(".r-lesson-pill.active");
    if (activePill) {
      activePill.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
    }

    // 同步筛选与遮盖按钮状态
    el.reviewFilterTabs.querySelectorAll(".r-filter-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.filter === session.reviewFilter);
    });
    el.btnMaskWords.classList.toggle("active", session.maskWords);
    el.btnMaskTrans.classList.toggle("active", session.maskTrans);

    // 过滤句子
    let items = lesson._items.slice();
    if (session.reviewFilter === "key") {
      items = items.filter((it) => it.isKeyTrans && !it.examYear);
    } else if (session.reviewFilter === "noexam") {
      items = items.filter((it) => !it.examYear);
    } else if (session.reviewFilter === "wrong") {
      items = items.filter((it) => store.wrongBook[it.uid]);
    }

    el.reviewCountMeta.textContent = `共 ${items.length} 句`;

    // 底部进度条
    const masteredInLesson = lesson._items.filter((it) => store.mastered[it.uid]).length;
    el.reviewBarLesson.textContent = `第 ${lesson.lessonNum} 课 · ${lesson.title}`;
    el.reviewBarProgress.textContent = `已掌握 ${masteredInLesson} / ${lesson._items.length} 句`;

    // 渲染每句精读卡片
    el.reviewCardsList.innerHTML = "";
    if (items.length === 0) {
      el.reviewCardsList.innerHTML = `<div class="review-empty">当前筛选条件下暂无句子，切换上方标签试试～</div>`;
      return;
    }

    items.forEach((item) => {
      const isPastExam = !!item.examYear;
      const isHighProb = !isPastExam && !!item.isKeyTrans;
      const isMastered = !!store.mastered[item.uid];
      const isWrong = !!store.wrongBook[item.uid];

      const card = document.createElement("article");
      card.className =
        "review-card" +
        (isHighProb ? " is-key-trans" : "") +
        (isPastExam ? " is-exam-low" : "");

      let priorityHtml = "";
      if (isHighProb) {
        priorityHtml = `<span class="priority-badge badge-key-trans">🔥 重点翻译 · 大概率考</span>`;
      } else if (isPastExam) {
        priorityHtml = `<span class="priority-badge badge-exam-low">📌 ${escapeHtml(item.examYear)}真题 · 低频</span>`;
      }

      const sentenceHtml = item.parts
        .map((part) => {
          if (typeof part === "string") return escapeHtml(part);
          const glossClass = session.maskWords ? "r-gloss masked" : "r-gloss";
          return `<span class="r-word-wrap"><span class="r-word-txt">${escapeHtml(part.w)}</span><span class="${glossClass}">${escapeHtml(part.a)}</span></span>`;
        })
        .join("");

      const transClass = session.maskTrans ? "review-trans-box masked" : "review-trans-box";

      card.innerHTML = `
        <div class="review-card-head">
          <div class="review-head-left">
            <span class="num-badge">${item.num}</span>
            ${priorityHtml}
          </div>
          <div class="review-head-actions">
            <button type="button" class="r-act-btn ${isMastered ? "mastered" : ""}" data-act="master">
              ${isMastered ? "✓ 已背" : "标记已背"}
            </button>
            <button type="button" class="r-act-btn ${isWrong ? "wrong" : ""}" data-act="wrong">
              ${isWrong ? "★ 错题" : "☆ 错题"}
            </button>
          </div>
        </div>
        <div class="review-sentence">${sentenceHtml}</div>
        <div class="${transClass}">
          <span class="review-trans-text">${escapeHtml(item.translation || "")}</span>
        </div>
      `;

      // 点词揭晓/重新遮盖单个词义
      card.querySelectorAll(".r-word-wrap").forEach((wrap) => {
        wrap.addEventListener("click", () => {
          const gloss = wrap.querySelector(".r-gloss");
          if (gloss) gloss.classList.toggle("masked");
        });
      });

      // 点击译文区揭晓/遮盖
      const transBox = card.querySelector(".review-trans-box");
      transBox.addEventListener("click", () => {
        transBox.classList.toggle("masked");
      });

      // 标记已背
      const masterBtn = card.querySelector('[data-act="master"]');
      masterBtn.addEventListener("click", () => {
        if (store.mastered[item.uid]) {
          delete store.mastered[item.uid];
          masterBtn.classList.remove("mastered");
          masterBtn.textContent = "标记已背";
        } else {
          store.mastered[item.uid] = true;
          masterBtn.classList.add("mastered");
          masterBtn.textContent = "✓ 已背";
        }
        saveStore();
        const mNow = lesson._items.filter((it) => store.mastered[it.uid]).length;
        el.reviewBarProgress.textContent = `已掌握 ${mNow} / ${lesson._items.length} 句`;
      });

      // 收藏错题
      const wrongBtn = card.querySelector('[data-act="wrong"]');
      wrongBtn.addEventListener("click", () => {
        if (store.wrongBook[item.uid]) {
          delete store.wrongBook[item.uid];
          wrongBtn.classList.remove("wrong");
          wrongBtn.textContent = "☆ 错题";
          showToast("已移出错题本");
        } else {
          store.wrongBook[item.uid] = true;
          wrongBtn.classList.add("wrong");
          wrongBtn.textContent = "★ 错题";
          showToast("已加入错题本");
        }
        saveStore();
      });

      el.reviewCardsList.appendChild(card);
    });
  }

  // ==================== 刷题练习视图 ====================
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
    el.viewReview.hidden = true;
    el.viewPractice.hidden = false;
    el.reviewBottomBar.hidden = true;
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
      el.topbarTitle.textContent = `全部 ${LESSONS.length} 篇混刷`;
    }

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

    const total = session.queue.length;
    el.practiceCounter.textContent = `${session.index + 1} / ${total}`;
    el.practiceProgressBar.style.width = `${Math.round(((session.index + 1) / total) * 100)}%`;

    el.qLessonBadge.textContent = `第 ${item.lessonNum} 课 · ${item.lessonTitle}`;
    el.qNumBadge.textContent = item.type === "exam" ? `${item.year} 真题` : `题 ${item.num}`;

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
    } else if (session.mode === "exam") {
      el.qNoteBanner.hidden = false;
      el.qNoteBanner.className = "q-note-banner note-low";
      el.qNoteBanner.textContent = "提示：历年真题已考过，原句再考概率较低，建议优先背诵「重点译」未考高频句。";
    } else {
      el.qNoteBanner.hidden = true;
    }

    updateBookmarkBtn(item.uid);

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

    el.btnPrev.disabled = session.index === 0;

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
    el.btnBookmarkWrong.textContent = isSaved ? "★ 错题" : "☆ 错题";
  }

  function renderSentence(item) {
    if (item.type === "exam") {
      el.qSentence.textContent = item.text;
      return;
    }

    let blankIdx = 0;
    const html = item.parts
      .map((part) => {
        if (typeof part === "string") return escapeHtml(part);
        const idx = blankIdx++;
        const numChar = CIRCLED_NUMS[idx] || `(${idx + 1})`;
        const res = session.blankResults[idx];
        const isActive = session.mode === "choice" && idx === session.activeBlankIdx;

        let chipClass = "word-chip";
        if (isActive) chipClass += " active";
        if (res && res.revealed) chipClass += res.ok ? " done-ok" : " done-err";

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
    el.choiceWordProgress.textContent = `${idx + 1} / ${blanks.length}`;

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

    store.stats.totalAttempts += 1;
    if (isOk) {
      store.stats.correctAttempts += 1;
    } else {
      store.wrongBook[item.uid] = true;
      updateBookmarkBtn(item.uid);
    }

    const allDone = item.blanks.every((_, i) => session.blankResults[i] && session.blankResults[i].revealed);
    if (allDone) {
      const allOk = item.blanks.every((_, i) => session.blankResults[i] && session.blankResults[i].ok);
      if (allOk) store.mastered[item.uid] = true;
      if (store.settings.autoTrans) setTranslationVisible(true);
    }
    saveStore();

    renderSentence(item);
    renderChoicePanel(item);
    updatePrimaryActionBtn();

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
      : `<strong>✕ 回答有误</strong>（已收录错题本）<br/>正确答案：「${escapeHtml(word)}」→ <strong>${escapeHtml(answer)}</strong>`;
  }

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
          if (nextInput) nextInput.focus();
          else checkAllFillAnswers(item);
        }
      });

      singleReveal.addEventListener("click", () => revealSingleFill(item, idx, row));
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

    if (store.settings.autoTrans) setTranslationVisible(true);
    saveStore();
    renderSentence(item);
    updatePrimaryActionBtn();
  }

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

  // ==================== 事件绑定 ====================
  function bindEvents() {
    // 首页默认刷题模式切换
    document.querySelectorAll(".mode-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        store.preferredMode = tab.dataset.mode;
        saveStore();
        document.querySelectorAll(".mode-tab").forEach((t) => {
          t.classList.toggle("active", t === tab);
        });
      });
    });

    // 首页分类筛选
    el.homeCatTabs.querySelectorAll(".cat-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        session.homeCat = tab.dataset.cat;
        el.homeCatTabs.querySelectorAll(".cat-tab").forEach((t) => t.classList.toggle("active", t === tab));
        renderLessonLibrary();
      });
    });

    // 首页 Bento 快捷入口
    el.btnStartAllRandom.addEventListener("click", () => {
      startPractice({ scopeType: "all", mode: store.preferredMode, shuffled: true });
    });

    el.btnStartReview.addEventListener("click", () => {
      startReview(session.reviewLessonId || (LESSONS[0] && LESSONS[0].id));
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

    // 顶部快捷主题切换
    el.btnTheme.addEventListener("click", () => {
      const order = ["paper", "sepia", "dark"];
      const next = order[(order.indexOf(store.settings.theme) + 1) % order.length];
      applyTheme(next);
      showToast(next === "paper" ? "主题：宣纸雅白" : next === "sepia" ? "主题：护眼暖黄" : "主题：深夜暗黑");
    });

    // 顶部快捷字号切换
    el.btnFont.addEventListener("click", () => {
      const order = ["sm", "md", "lg"];
      const next = order[(order.indexOf(store.settings.fontSize) + 1) % order.length];
      applyFontSize(next);
      showToast(`字号：${next === "sm" ? "偏小" : next === "md" ? "标准" : "偏大"}`);
    });

    // 复习模式筛选与遮盖按钮
    el.reviewFilterTabs.querySelectorAll(".r-filter-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        session.reviewFilter = btn.dataset.filter;
        renderReviewView();
      });
    });

    el.btnMaskWords.addEventListener("click", () => {
      session.maskWords = !session.maskWords;
      renderReviewView();
      showToast(session.maskWords ? "已遮盖词义，点词可揭晓" : "已展开全部词义");
    });

    el.btnMaskTrans.addEventListener("click", () => {
      session.maskTrans = !session.maskTrans;
      renderReviewView();
      showToast(session.maskTrans ? "已遮盖译文，点击译文可揭晓" : "已展开全部译文");
    });

    el.btnReviewToPractice.addEventListener("click", () => {
      startPractice({
        scopeType: "lesson",
        scopeLessonId: session.reviewLessonId,
        mode: store.preferredMode,
        shuffled: false
      });
    });

    // 练习内模式切换（含一键切到复习模式）
    el.practiceModeSwitch.querySelectorAll(".seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const newMode = btn.dataset.mode;
        if (newMode === "review") {
          const curItem = session.queue[session.index];
          const targetLessonId = (curItem && curItem.lessonId) || session.scopeLessonId || (LESSONS[0] && LESSONS[0].id);
          startReview(targetLessonId);
          return;
        }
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
                  ? "当前范围暂无重点预测翻译句"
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

    // 收藏错题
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

    // 翻译自评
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

    // 底部操作栏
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
        if (!session.fillChecked) checkAllFillAnswers(item, false);
        else goNextQuestion();
      } else if (session.mode === "exam" || session.mode === "keytrans") {
        if (!session.transVisible) {
          setTranslationVisible(true);
          updatePrimaryActionBtn();
        } else {
          goNextQuestion();
        }
      } else {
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

    el.btnCloseSettings.addEventListener("click", () => { el.modalSettings.hidden = true; });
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

    document.querySelectorAll(".theme-btn").forEach((btn) => {
      btn.addEventListener("click", () => applyTheme(btn.dataset.theme));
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
        else if (session.view === "review") renderReviewView();
        else updateBookmarkBtn(session.queue[session.index]?.uid);
      }
    });

    el.btnResetAll.addEventListener("click", () => {
      if (confirm("确定重置所有刷题记录、掌握进度和错题本吗？")) {
        store = JSON.parse(JSON.stringify(defaultStore));
        saveStore();
        applyTheme(store.settings.theme);
        applyFontSize(store.settings.fontSize);
        el.modalSettings.hidden = true;
        showToast("已重置全部记录");
        renderHome();
      }
    });
  }

  // 初始化
  applyTheme(store.settings.theme);
  applyFontSize(store.settings.fontSize);
  bindEvents();
  renderHome();
})();

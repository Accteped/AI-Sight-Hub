/* ============================================================
   阅读页逻辑 —— 新标签页展示单篇文章（Markdown + LaTeX）
   ============================================================ */

(function () {
  "use strict";

  var STATUS_TEXT = {
    pending: "排队中",
    fetching: "抓取中",
    analyzing: "分析中",
    done: "已完成",
    failed: "失败"
  };

  var $ = function (id) { return document.getElementById(id); };

  var el = {
    backLink: $("back-link"),
    no: $("reader-no"),
    status: $("reader-status"),
    title: $("reader-title"),
    summary: $("reader-summary"),
    meta: $("reader-meta"),
    tags: $("reader-tags"),
    content: $("content"),
    footModel: $("foot-model"),
    toggleRaw: $("toggle-raw"),
    toast: $("toast")
  };

  var rawContent = "";
  var showingRaw = false;

  /* ── 工具 ─────────────────────────────────────────── */

  function pad4(n) {
    var s = String(n == null ? 0 : n);
    while (s.length < 4) { s = "0" + s; }
    return s;
  }

  function formatTime(value) {
    if (!value) { return ""; }
    var iso = String(value).replace(" ", "T");
    if (iso.indexOf("Z") < 0 && iso.indexOf("+") < 0) { iso += "Z"; }
    var d = new Date(iso);
    if (isNaN(d.getTime())) { return String(value); }
    var p = function (n) { return String(n).length < 2 ? "0" + n : String(n); };
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) +
      " " + p(d.getHours()) + ":" + p(d.getMinutes());
  }

  var toastTimer = null;

  function toast(message) {
    el.toast.textContent = message;
    el.toast.hidden = false;
    void el.toast.offsetWidth;
    el.toast.dataset.show = "true";
    if (toastTimer) { clearTimeout(toastTimer); }
    toastTimer = setTimeout(function () {
      el.toast.dataset.show = "false";
      setTimeout(function () { el.toast.hidden = true; }, 220);
    }, 3000);
  }

  function showEmpty(title, text) {
    el.title.textContent = title;
    el.summary.hidden = true;
    el.content.textContent = "";
    var box = document.createElement("div");
    box.className = "reader-empty";
    var t = document.createElement("p");
    t.className = "reader-empty-title";
    t.textContent = title;
    var d = document.createElement("p");
    d.className = "reader-empty-text";
    d.textContent = text;
    box.appendChild(t);
    box.appendChild(d);
    el.content.appendChild(box);
  }

  /* ── Markdown 渲染 + XSS 防护 ─────────────────────── */

  // 原文可能来自任意网页，里面完全可能带 <script>、onerror=、javascript: 等。
  // marked 默认不会清洗，所以这里渲染后必须剥离危险内容。
  var BANNED_TAGS = [
    "script", "style", "iframe", "object", "embed", "form",
    "input", "button", "textarea", "select", "option",
    "link", "meta", "base", "frame", "frameset", "applet"
  ];

  function sanitize(container) {
    // 1. 移除危险标签
    BANNED_TAGS.forEach(function (tag) {
      var nodes = container.querySelectorAll(tag);
      for (var i = 0; i < nodes.length; i++) {
        nodes[i].remove();
      }
    });

    // 2. 过滤所有属性：只留白名单，且去掉 javascript:/data: 协议
    var all = container.querySelectorAll("*");
    for (var i = 0; i < all.length; i++) {
      var node = all[i];
      var attrs = Array.prototype.slice.call(node.attributes);
      for (var j = 0; j < attrs.length; j++) {
        var name = attrs[j].name.toLowerCase();
        var value = attrs[j].value;

        // 事件处理属性一律删除
        if (name.indexOf("on") === 0) {
          node.removeAttribute(attrs[j].name);
          continue;
        }

        if (name === "href" || name === "src" || name === "xlink:href") {
          var v = String(value).trim().toLowerCase();
          if (v.indexOf("javascript:") === 0 ||
              v.indexOf("data:") === 0 ||
              v.indexOf("vbscript:") === 0) {
            node.removeAttribute(attrs[j].name);
          }
          continue;
        }

        // 其余属性只允许无害集合
        var allowed = ["href", "src", "alt", "title", "class", "id", "colspan", "rowspan", "align"];
        if (allowed.indexOf(name) < 0 && name.indexOf("aria-") !== 0) {
          node.removeAttribute(attrs[j].name);
        }
      }
    }
  }

  // 粗略判断内容是否含 Markdown 结构。
  // 纯文本（如网页正文抽取结果）如果按 Markdown 渲染，
  // 原有的换行和缩进会被吃掉，代码块会变成普通段落。
  function looksLikeMarkdown(text) {
    if (!text) { return false; }
    // 只需要命中少量明确信号即可，宁少勿多
    var signals = [
      /^#{1,6}\s+\S/m,          // 标题
      /```/,                     // 代码围栏
      /^\s*[-*+]\s+\S/m,         // 无序列表
      /^\s*\d+\.\s+\S/m,         // 有序列表
      /^\s*>\s+\S/m,             // 引用
      /\*\*[^*\n]+\*\*/,         // 粗体
      /\[[^\]\n]+\]\([^)\n]+\)/, // 链接
      /^\|.*\|.*$/m              // 表格
    ];
    var hits = 0;
    for (var i = 0; i < signals.length; i++) {
      if (signals[i].test(text)) { hits++; }
    }
    return hits >= 2;
  }

  /* ── 纯文本结构推断 ───────────────────────────────────
     网页正文抽取出来的内容通常没有 Markdown 语法，
     直接按原文排版会变成一整块没有层次的文字。
     这里根据行的形态推断标题层级，再交给 marked 渲染。
     ─────────────────────────────────────────────────── */

  // 行尾标点：有这些说明是一个完整句子，不是标题
  var SENTENCE_END = /[。！？；，、,;!?：:…]$/;

  // 序号前缀：一、 二、 1. 1.1 1.1.1 （1） (1) ① etc
  var ORDERED_PATTERNS = [
    { re: /^[一二三四五六七八九十百]+\s*[、.．]/, level: 2 },
    { re: /^[（(][一二三四五六七八九十]+[)）]\s*/, level: 3 },
    { re: /^\d+\.\d+\.\d+\s+/, level: 4 },
    { re: /^\d+\.\d+\s+/, level: 3 },
    { re: /^\d+\.\s+/, level: 2 },
    { re: /^[（(]\d+[)）]\s*/, level: 3 },
    { re: /^[①②③④⑤⑥⑦⑧⑨⑩]\s*/, level: 3 }
  ];

  // 整行是否像标记语法（代码、公式、链接、列表）
  function isMarkupLine(line) {
    return /^\s*([-*+>|]|\d+\.)\s/.test(line) ||
           /^#{1,6}\s/.test(line) ||
           line.indexOf("```") === 0 ||
           /\$\$/.test(line);
  }

  // 判定一个短行属于几级标题；返回 0 表示不是标题
  function classifyHeading(line, nextBlank, isFirst) {
    var s = line.trim();
    if (!s) { return 0; }
    if (s.length > 40) { return 0; }                 // 太长不像标题
    if (SENTENCE_END.test(s)) { return 0; }          // 以句末标点结尾，是句子
    if (isMarkupLine(s)) { return 0; }               // 本身是标记语法

    // 1) 显式序号
    for (var i = 0; i < ORDERED_PATTERNS.length; i++) {
      if (ORDERED_PATTERNS[i].re.test(s)) {
        return ORDERED_PATTERNS[i].level;
      }
    }

    // 2) 副标题：用 | 或 —— 分隔的短行
    if (/^[^|]{2,30}[|｜]/.test(s)) { return 2; }

    // 3) 冒号结尾的引导句，如「核心特性：」
    if (/[：:]$/.test(s) && s.length <= 30) { return 3; }

    // 4) 无标点的短行：靠长度与上下文判断
    //    首行且很短、后面紧跟空行 → 最可能是文章主标题
    if (s.length <= 30) {
      if (isFirst && s.length <= 25) { return 1; }
      if (nextBlank) { return 2; }
    }

    return 0;
  }

  // 把无 Markdown 语法的纯文本推断成带标题的 Markdown
  function inferStructure(text) {
    var lines = text.split(/\r?\n/);
    var out = [];
    var seenContent = false;
    var para = [];                    // 当前段落缓冲区

    function flushPara() {
      if (!para.length) { return; }
      // 中文行之间不加空格，英文单词之间补空格
      var buf = para[0];
      for (var k = 1; k < para.length; k++) {
        var piece = para[k];
        var needSpace = /[A-Za-z0-9]$/.test(buf) && /^[A-Za-z0-9]/.test(piece);
        buf += (needSpace ? " " : "") + piece;
      }
      out.push(buf);
      out.push("");
      para = [];
    }

    for (var i = 0; i < lines.length; i++) {
      var raw = lines[i];
      var s = raw.trim();

      // 空行 = 段落边界
      if (!s) {
        flushPara();
        if (out.length && out[out.length - 1] !== "") { out.push(""); }
        continue;
      }

      // 代码块：原样保留
      if (s.indexOf("```") === 0) {
        flushPara();
        out.push(s);
        i++;
        while (i < lines.length && lines[i].trim().indexOf("```") !== 0) {
          out.push(lines[i]);
          i++;
        }
        if (i < lines.length) { out.push(lines[i].trim()); }
        out.push("");
        seenContent = true;
        continue;
      }

      // 已是 Markdown 语法（列表、引用等）
      if (isMarkupLine(s)) {
        flushPara();
        out.push(s);
        seenContent = true;
        continue;
      }

      var nextBlank = (i + 1 >= lines.length) || !lines[i + 1].trim();
      var level = classifyHeading(s, nextBlank, !seenContent);

      // 命中标题：结束当前段落，输出标题
      if (level > 0) {
        flushPara();
        if (out.length && out[out.length - 1] !== "") { out.push(""); }
        out.push(new Array(level + 1).join("#") + " " + s);
        out.push("");
        seenContent = true;
        continue;
      }

      // 正文行：累积到段落缓冲里。
      // 连续的短行会合并成一段（网页抽取常见的一句一行），
      // 遇到明显的新句群（以句末标点结尾且不短）则收束成段。
      para.push(s);
      seenContent = true;

      var endsSentence = /[。！？；.!?;]$/.test(s);
      var isLong = s.length >= 40;
      if (isLong && endsSentence) { flushPara(); }
    }

    flushPara();
    return out.join("\n");
  }

  function renderMarkdown(text) {
    if (typeof marked === "undefined") {
      // 库缺失时降级为纯文本，保留换行
      el.content.classList.add("is-plain");
      el.content.textContent = text;
      renderMath();
      return;
    }

    el.content.classList.remove("is-plain", "is-raw");

    // 双层渲染：
    //  - 内容本身含 Markdown 语法 → 直接交给 marked
    //  - 内容是纯文本（网页抽取结果）→ 先推断标题层级，再交给 marked
    var source = looksLikeMarkdown(text) ? text : inferStructure(text);

    // 关键：先把块级公式 $$...$$ 抽出来占位。
    // marked 会把公式内部的换行转成 <br>，KaTeX 就认不出定界符了。
    var blocks = [];
    var protectedText = source.replace(/\$\$([\s\S]+?)\$\$/g, function (_, body) {
      blocks.push(body);
      return "\n\nMATHBLOCK" + (blocks.length - 1) + "\n\n";
    });

    var html = marked.parse(protectedText, { breaks: true, gfm: true });

    // 先塞进游离容器，清洗后再插进页面——避免脚本在插入瞬间执行
    var holder = document.createElement("div");
    holder.innerHTML = html;
    sanitize(holder);

    // 把占位符还原成真正的 $$...$$ 文本，交给 KaTeX 排版
    var placeholders = holder.querySelectorAll("*");
    for (var i = 0; i < placeholders.length; i++) {
      var node = placeholders[i];
      if (node.children.length === 0 && /MATHBLOCK\d+/.test(node.textContent)) {
        node.textContent = node.textContent.replace(/MATHBLOCK(\d+)/g, function (_, idx) {
          return "$$" + blocks[Number(idx)] + "$$";
        });
      }
    }

    el.content.textContent = "";
    while (holder.firstChild) {
      el.content.appendChild(holder.firstChild);
    }

    // 链接统一新窗口打开
    var links = el.content.querySelectorAll("a[href]");
    for (var i = 0; i < links.length; i++) {
      links[i].setAttribute("target", "_blank");
      links[i].setAttribute("rel", "noopener noreferrer");
    }

    renderMath();
  }

  function renderMath() {
    if (typeof renderMathInElement !== "function") { return; }
    try {
      renderMathInElement(el.content, {
        delimiters: [
          { left: "$$", right: "$$", display: true },
          { left: "\\[", right: "\\]", display: true },
          { left: "\\(", right: "\\)", display: false },
          { left: "$", right: "$", display: false }
        ],
        throwOnError: false,
        ignoredTags: ["script", "noscript", "style", "textarea", "pre", "code"]
      });
    } catch (e) {
      // 公式渲染失败不影响正文
      if (window.console) { console.warn("KaTeX render failed:", e); }
    }
  }

  /* ── 文本清洗 ─────────────────────────────────────── */

  // 摘要 / 标签来自模型对原文的加工，原文若是 Markdown，
  // 这些字段会被语法符号污染。这里去掉行内语法标记。
  function stripInlineMarkdown(s) {
    return String(s == null ? "" : s)
      .replace(/```[\s\S]*?```/g, " ")        // 代码块
      .replace(/\$\$[\s\S]*?\$\$/g, " ")      // 块级公式
      .replace(/`[^`]*`/g, " ")               // 行内代码
      .replace(/\*\*([^*]+)\*\*/g, "$1")      // 粗体
      .replace(/\*([^*]+)\*/g, "$1")          // 斜体
      .replace(/__([^_]+)__/g, "$1")
      .replace(/^#{1,6}\s+/gm, "")            // 标题标记
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1") // 链接 → 文字
      .replace(/^\s*[-*+]\s+/gm, "")          // 列表符号
      .replace(/\s+/g, " ")                   // 合并空白
      .trim();
  }

  // 标签：只保留干净短词。模型在 mock 模式下会把原文切片当标签，
  // 因此代码片段、公式残片、纯符号都要丢掉。
  var NOISE_TAG = /[\\${}#|`^*_\[\]<>()=;,]/;

  function cleanTag(t) {
    var s = String(t == null ? "" : t).replace(/\s+/g, " ").trim();
    if (!s) { return ""; }
    if (NOISE_TAG.test(s)) { return ""; }
    if (s.length < 2 || s.length > 24) { return ""; }
    // 至少要有一个中文字或连续字母，纯数字/纯符号不要
    if (!/[\u4e00-\u9fa5]|[A-Za-z]{2,}/.test(s)) { return ""; }
    return s;
  }

  /* ── 渲染页面 ─────────────────────────────────────── */

  function renderMeta(item) {
    el.meta.textContent = "";

    var pairs = [];
    if (item.category) { pairs.push({ text: item.category }); }
    if (item.model) { pairs.push({ text: item.model }); }
    if (item.create_at) { pairs.push({ text: formatTime(item.create_at) }); }
    if (item.url) { pairs.push({ text: item.url, href: item.url }); }

    pairs.forEach(function (p) {
      var s = document.createElement(p.href ? "a" : "span");
      if (p.href) {
        s.href = p.href;
        s.target = "_blank";
        s.rel = "noopener noreferrer";
      }
      s.textContent = p.text;
      if (p.href) { s.title = p.text; }
      el.meta.appendChild(s);
    });
  }

  function renderTags(item) {
    el.tags.textContent = "";
    var list = [];

    if (Array.isArray(item.tags)) {
      item.tags.forEach(function (t) {
        var c = cleanTag(t);
        if (c && list.indexOf(c) < 0) { list.push(c); }
      });
    }
    if (Array.isArray(item.keywords)) {
      item.keywords.forEach(function (k) {
        var c = cleanTag(k);
        if (c && list.indexOf(c) < 0) { list.push(c); }
      });
    }

    if (!list.length) {
      el.tags.hidden = true;
      return;
    }

    list.forEach(function (t) {
      var span = document.createElement("span");
      span.className = "tag";
      span.textContent = t;
      el.tags.appendChild(span);
    });
    el.tags.hidden = false;
  }

  function render(item) {
    document.title = (item.title && item.title.trim() ? item.title : "阅读") + " — AI Insight Hub";

    el.no.textContent = "#" + pad4(item.id);

    var statusText = STATUS_TEXT[item.status] || item.status || "未知";
    el.status.dataset.status = item.status || "";
    el.status.textContent = "";
    var dot = document.createElement("span");
    dot.className = "status-dot";
    el.status.appendChild(dot);
    el.status.appendChild(document.createTextNode(statusText));

    el.title.textContent = item.title && item.title.trim()
      ? stripInlineMarkdown(item.title)
      : "（未生成标题）";

    var cleanSummary = stripInlineMarkdown(item.summary || "");
    if (cleanSummary) {
      el.summary.textContent = cleanSummary;
      el.summary.hidden = false;
    } else {
      el.summary.hidden = true;
    }

    renderMeta(item);
    renderTags(item);

    rawContent = item.content || "";

    if (item.status === "failed" && item.error) {
      var errBox = document.createElement("p");
      errBox.className = "detail-error";
      errBox.textContent = "分析失败：" + item.error;
      el.content.textContent = "";
      el.content.appendChild(errBox);
      if (rawContent.trim()) {
        var pre = document.createElement("pre");
        pre.className = "detail-content";
        pre.textContent = rawContent;
        el.content.appendChild(pre);
      }
      el.toggleRaw.hidden = true;
      return;
    }

    if (!rawContent.trim()) {
      el.toggleRaw.hidden = true;
      showEmpty("没有正文", "这条记录还没有抓取到内容，可能是抓取失败或只保存了元信息。");
      return;
    }

    el.toggleRaw.hidden = false;
    renderMarkdown(rawContent);

    el.footModel.textContent = item.model ? "模型 " + item.model : "模型未知";
  }

  function loadConfig() {
    fetch("/api/config").then(function (r) { return r.json(); }).then(function (cfg) {
      var llm = (cfg && cfg.llm) || {};
      if (llm.degraded === true) {
        el.footModel.textContent =
          "模型 " + (llm.model || "mock") + " · 缺 Key 已降级为规则模拟";
      } else if (llm.provider === "mock") {
        el.footModel.textContent = "模型 " + (llm.model || "mock") + " · 规则模拟";
      } else if (llm.model) {
        el.footModel.textContent = "模型 " + llm.model;
      }
    }).catch(function () { /* 忽略 */ });
  }

  /* ── 原文切换 ─────────────────────────────────────── */

  el.toggleRaw.addEventListener("click", function () {
    showingRaw = !showingRaw;
    el.toggleRaw.textContent = showingRaw ? "渲染 Markdown" : "显示原文";

    if (showingRaw) {
      el.content.textContent = rawContent;
      el.content.classList.add("is-raw");
    } else {
      el.content.classList.remove("is-raw");
      renderMarkdown(rawContent);
    }
  });

  /* ── 启动 ─────────────────────────────────────────── */

  var params = new URLSearchParams(window.location.search);
  var id = params.get("id");

  loadConfig();

  if (!id || !/^\d+$/.test(id)) {
    showEmpty("缺少文章编号", "请从列表页点击条目进入，或检查地址栏的 id 参数。");
    el.toggleRaw.hidden = true;
    return;
  }

  fetch("/api/items/" + encodeURIComponent(id))
    .then(function (res) {
      if (res.status === 404) {
        showEmpty("文章不存在", "这条记录可能已被删除。");
        el.toggleRaw.hidden = true;
        return null;
      }
      if (!res.ok) { throw new Error("HTTP " + res.status); }
      return res.json();
    })
    .then(function (item) {
      if (item) { render(item); }
    })
    .catch(function (err) {
      showEmpty("加载失败", "无法读取文章内容，请稍后重试。");
      el.toggleRaw.hidden = true;
      toast("加载失败：" + err.message);
    });

})();

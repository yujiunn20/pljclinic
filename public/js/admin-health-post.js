(function () {
  const editorEl = document.getElementById("quill-editor");
  if (!editorEl || typeof Quill === "undefined") return;

  const toolbarOptions = [
    [{ font: [] }, { size: ["small", false, "large", "huge"] }],
    ["bold", "italic", "underline", "strike"],
    [{ color: [] }, { background: [] }],
    [{ align: [] }],
    [{ list: "ordered" }, { list: "bullet" }],
    ["link"],
    ["clean"],
  ];

  const quill = new Quill("#quill-editor", {
    theme: "snow",
    modules: { toolbar: toolbarOptions },
    placeholder: "輸入文字內容…",
  });

  function bakeQuillFormats(root) {
    root.querySelectorAll('[class*="ql-color-"], [class*="ql-bg-"], [class*="ql-size-"], [class*="ql-align-"], [class*="ql-font-"]').forEach((el) => {
      const cs = window.getComputedStyle(el);

      if ([...el.classList].some((c) => c.startsWith("ql-color-")) && cs.color) {
        el.style.color = cs.color;
      }
      if ([...el.classList].some((c) => c.startsWith("ql-bg-")) && cs.backgroundColor && cs.backgroundColor !== "rgba(0, 0, 0, 0)") {
        el.style.backgroundColor = cs.backgroundColor;
      }
      if ([...el.classList].some((c) => c.startsWith("ql-size-")) && cs.fontSize) {
        el.style.fontSize = cs.fontSize;
      }
      if ([...el.classList].some((c) => c.startsWith("ql-align-")) && cs.textAlign) {
        el.style.textAlign = cs.textAlign;
      }
      if ([...el.classList].some((c) => c.startsWith("ql-font-")) && cs.fontFamily) {
        el.style.fontFamily = cs.fontFamily;
      }

      el.className = [...el.classList]
        .filter((c) => !c.startsWith("ql-color-") && !c.startsWith("ql-bg-"))
        .join(" ");

      if (!el.className.trim()) el.removeAttribute("class");
    });
  }

  const form = editorEl.closest("form");
  const hiddenHtml = document.getElementById("text-block-html");
  const hiddenId = document.getElementById("text-block-id");
  const btnSubmit = document.getElementById("text-block-submit");
  const btnCancel = document.getElementById("text-block-cancel");

  if (form && hiddenHtml) {
    form.addEventListener("submit", () => {
      bakeQuillFormats(quill.root);
      hiddenHtml.value = quill.root.innerHTML;
    });
  }

  // 點「編輯」：把內容塞進 quill，並設定 block_id → 後端會走 UPDATE
  document.querySelectorAll("[data-edit-text]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const blockId = btn.getAttribute("data-block-id");
      const html = decodeURIComponent(btn.getAttribute("data-html") || "");

      quill.root.innerHTML = html;
      if (hiddenId) hiddenId.value = blockId;

      if (btnSubmit) btnSubmit.textContent = "儲存文字區塊變更";
      if (btnCancel) btnCancel.classList.remove("hidden");

      editorEl.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  });

  if (btnCancel) {
    btnCancel.addEventListener("click", () => {
      quill.setText("");
      if (hiddenId) hiddenId.value = "";
      if (btnSubmit) btnSubmit.textContent = "＋ 新增文字區塊";
      btnCancel.classList.add("hidden");
    });
  }

  // === Auto-generate slug from title (frontend safety) ===
  document.addEventListener("DOMContentLoaded", () => {
    const titleInput = document.querySelector('input[name="title"]');
    const slugInput = document.querySelector('input[name="slug"]');

    if (!titleInput || !slugInput) return;

    // 只有在「slug 為空」時才自動產，避免覆蓋手動輸入
    titleInput.addEventListener("input", () => {
      if (slugInput.value.trim()) return;

      const raw = titleInput.value.trim();
      if (!raw) return;

      // 英文 / 數字 safe slug
      let slug = raw
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");

      // ⭐ 關鍵：中文或轉換失敗 fallback
      if (!slug) {
        slug = "post-" + Date.now();
      }

      slugInput.value = slug;
    });
  });

})();



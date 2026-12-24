/* 3D asset library. */
(function () {
  "use strict";
  const EDL = window.EDL, { $, segmented } = EDL.ui, { esc } = EDL.fmt;
  EDL.createAssetsView = function ({ gl, a3d, factory, spawn }) {
    const scene = EDL.createAssetScene({ gl, a3d, factory, canvas: $("assetCanvas") });
    let cat = "all", id = null;
    const cats = [["all", "全部"], ["hardware", "硬件"], ["graspable", "可抓物体"], ["container", "容器工装"]];
    $("assetCats").innerHTML = cats.map(([k, l]) => `<button type="button" data-cat="${k}" aria-pressed="${k === "all"}">${l}</button>`).join("");
    segmented($("assetCats"), "cat", (c) => { cat = c; list(); });
    function list() {
      $("assetList").innerHTML = a3d.catalog.filter((c) => cat === "all" || c.category === cat).map((c) => `<button type="button" data-id="${esc(c.id)}" aria-current="${c.id === id}"><strong>${esc(c.name_zh)}</strong><span class="dim">${c.extents_mm.join(" × ")} mm，${c.faces} 面</span></button>`).join("");
    }
    function select(x) {
      id = x;
      const c = a3d.catalog.find((k) => k.id === x), full = x === "umi_f3_full";
      scene.select(x);
      $("assetTitle").textContent = c.name_zh;
      $("assetRig").hidden = $("aRobotLbl").hidden = !full;
      $("aSpawn").hidden = c.category === "hardware";
      $("aOpen").value = 28; $("oaOpen").textContent = "28°"; $("aExp").value = 0; $("oaExp").textContent = "0%";
      $("assetMeta").innerHTML = `<dl class="kv"><dt>尺寸</dt><dd class="mono">${c.extents_mm.join(" × ")} mm</dd><dt>网格</dt><dd>${c.faces} 面，${c.watertight ? "封闭" : "有开口"}</dd><dt>说明</dt><dd>${esc(c.role_zh || "")}</dd>${c.check_zh ? `<dt>检查</dt><dd>${esc(c.check_zh)}</dd>` : ""}</dl>`;
      list();
    }
    $("assetList").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) select(b.dataset.id); });
    $("aWire").addEventListener("change", (e) => scene.setWire(e.target.checked));
    $("aBox").addEventListener("change", (e) => scene.setBox(e.target.checked));
    $("aRobot").addEventListener("change", (e) => scene.setRobot(e.target.checked));
    $("aOpen").addEventListener("input", (e) => { $("oaOpen").textContent = `${e.target.value}°`; scene.setOpen(Number(e.target.value)); });
    $("aExp").addEventListener("input", (e) => { $("oaExp").textContent = `${e.target.value}%`; scene.setExplode(Number(e.target.value)); });
    $("aSpawn").addEventListener("click", () => spawn(id));
    return { open() { if (!id) select("umi_f3_full"); }, tick() { scene.tick(); } };
  };
})();

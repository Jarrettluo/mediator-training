// 顶部角色切换条：两个标签（头像 / 名字 / 最后消息预览 / 未读角标）
const PREVIEW_MAX = 24;

/** 取"说话时的名字"：operator 的 name 是"培训机构负责人"，太长，优先用 role_label。*/
function speakName(npc) {
  return npc.role_label || npc.name || npc.display_name || npc.npc_id;
}

export class RoleSwitcher {
  constructor({ npcs, onSwitch }) {
    this.npcs = npcs || [];
    this.onSwitch = onSwitch;
    this._unread = {};
    this._tabs = new Map();
    this.element = this._render();
  }

  _render() {
    const el = document.createElement("div");
    el.className = "switcher";
    for (const npc of this.npcs) {
      const tab = document.createElement("button");
      tab.className = "switcher__tab";
      tab.dataset.role = npc.npc_id;

      const avatar = document.createElement("div");
      avatar.className = "switcher__avatar";
      if (npc.avatar) {
        const img = document.createElement("img");
        img.src = npc.avatar;
        img.alt = "";
        img.addEventListener("error", () => { img.hidden = true; });
        avatar.appendChild(img);
      }
      const initial = document.createElement("span");
      initial.className = "switcher__initial";
      initial.textContent = speakName(npc).slice(0, 1);
      avatar.appendChild(initial);

      const text = document.createElement("div");
      text.className = "switcher__text";
      const name = document.createElement("div");
      name.className = "switcher__name";
      name.textContent = speakName(npc);
      const preview = document.createElement("div");
      preview.className = "switcher__preview";
      preview.textContent = "尚未发言";
      text.append(name, preview);

      const dot = document.createElement("span");
      dot.className = "switcher__dot";

      tab.append(avatar, text, dot);
      tab.addEventListener("click", () => {
        this.clearUnread(npc.npc_id);
        if (this.onSwitch) this.onSwitch(npc.npc_id);
      });

      this._tabs.set(npc.npc_id, { tab, preview, dot });
      el.appendChild(tab);
    }
    return el;
  }

  setActive(npcId) {
    this.element.dataset.role = npcId;
    this._tabs.forEach(({ tab }, id) => {
      tab.classList.toggle("switcher__tab--active", id === npcId);
    });
  }

  setUnread(npcId, count) {
    this._unread[npcId] = count;
    const entry = this._tabs.get(npcId);
    if (!entry) return;
    let badge = entry.tab.querySelector(".switcher__badge");
    if (count <= 0) {
      if (badge) badge.remove();
      return;
    }
    if (!badge) {
      badge = document.createElement("span");
      badge.className = "switcher__badge";
      entry.tab.appendChild(badge);
    }
    badge.textContent = count > 9 ? "9+" : String(count);
  }

  clearUnread(npcId) {
    this.setUnread(npcId, 0);
  }

  setPreview(npcId, text) {
    const entry = this._tabs.get(npcId);
    if (!entry) return;
    const trimmed = String(text || "").trim();
    entry.preview.textContent = trimmed.length > PREVIEW_MAX
      ? trimmed.slice(0, PREVIEW_MAX) + "…"
      : (trimmed || "尚未发言");
  }
}

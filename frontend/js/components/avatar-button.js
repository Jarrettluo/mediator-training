// 头像按钮组件
export class AvatarButton {
  constructor(npc, onClick) {
    this.npc = npc;
    this.onClick = onClick;
    this.active = false;
    this.element = this._render();
  }

  _render() {
    const el = document.createElement("button");
    el.className = "avatar-btn";
    el.dataset.npcId = this.npc.npc_id;
    el.dataset.role = this.npc.npc_id;
    el.type = "button";
    el.setAttribute("aria-label", `切换至${this.npc.display_name || this.npc.name}`);
    el.innerHTML = this._getInner();

    const image = el.querySelector(".avatar-btn__image");
    if (image) {
      image.addEventListener("error", () => {
        image.hidden = true;
        el.querySelector(".avatar-btn__placeholder").hidden = false;
      }, { once: true });
    }

    el.addEventListener("click", () => this.onClick && this.onClick(this.npc.npc_id));
    return el;
  }

  _getInner() {
    const initial = (this.npc.role_label || this.npc.name || "?").charAt(0);
    const avatarFile = this.npc.avatar ? this.npc.avatar.split("/").pop() : "";
    const avatarSrc = avatarFile ? `./assets/avatars/${encodeURIComponent(avatarFile)}` : "";
    const image = avatarSrc
      ? `<img class="avatar-btn__image" src="${avatarSrc}" alt="${escapeHtml(this.npc.name || "角色头像")}">`
      : "";

    return `
      <div class="avatar-btn__circle">
        ${image}
        <div class="avatar-btn__placeholder" ${avatarSrc ? "hidden" : ""}>${escapeHtml(initial)}</div>
      </div>
      <div class="avatar-btn__role">${escapeHtml(this.npc.display_name || this.npc.role_label)}</div>
      <div class="avatar-btn__name">${escapeHtml(this.npc.name)}</div>
      <div class="avatar-btn__status">${this._getStatus()}</div>
    `;
  }

  _getStatus() {
    return this.active
      ? '<span class="status-dot" aria-hidden="true"></span><span>通话中</span>'
      : "<span>点击切换</span>";
  }

  setActive(active) {
    this.active = active;
    this.element.classList.toggle("avatar-btn--active", active);
    this.element.setAttribute("aria-pressed", String(active));
    this.element.querySelector(".avatar-btn__status").innerHTML = this._getStatus();
  }
}

function escapeHtml(s) {
  return String(s || "").replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

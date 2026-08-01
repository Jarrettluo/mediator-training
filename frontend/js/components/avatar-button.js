// 头像按钮组件
export class AvatarButton {
  constructor(npc, onClick) {
    this.npc = npc;  // {npc_id, name, display_name, role_label, avatar}
    this.onClick = onClick;
    this.active = false;
    this.element = this._render();
  }

  _render() {
    const el = document.createElement("button");
    el.className = "avatar-btn";
    el.dataset.npcId = this.npc.npc_id;
    el.innerHTML = this._getInner();
    el.addEventListener("click", () => this.onClick && this.onClick(this.npc.npc_id));
    return el;
  }

  _getInner() {
    const initial = (this.npc.role_label || this.npc.name || "?").charAt(0);
    const avatarHtml = this.npc.avatar
      ? `<img src="./assets/avatars/${this.npc.avatar.split("/").pop()}" alt="" onerror="this.outerHTML='<div class=\\'avatar-btn__placeholder\\'>${initial}</div>'">`
      : `<div class="avatar-btn__placeholder">${initial}</div>`;
    return `
      <div class="avatar-btn__circle">${avatarHtml}</div>
      <div class="avatar-btn__role">${this.npc.display_name || this.npc.role_label}</div>
      <div class="avatar-btn__name">${this.npc.name}</div>
      <div class="avatar-btn__status">${this.active ? "● 通话中" : "点此切换"}</div>
    `;
  }

  setActive(active) {
    this.active = active;
    this.element.classList.toggle("avatar-btn--active", active);
    this.element.querySelector(".avatar-btn__status").textContent = active ? "● 通话中" : "点此切换";
  }
}

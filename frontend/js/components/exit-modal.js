// 退出二次确认弹窗
export class ExitModal {
  constructor({ onConfirm }) {
    this.onConfirm = onConfirm;
    this._open = false;
    this.element = this._render();
    this.element.hidden = true;
  }

  get isOpen() {
    return this._open;
  }

  _render() {
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    // 点蒙层关闭（点对话框内部不关闭）
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) this.close();
    });

    const dialog = document.createElement("div");
    dialog.className = "modal__dialog";
    const title = document.createElement("h3");
    title.className = "modal__title";
    title.textContent = "结束本次调解？";
    const body = document.createElement("p");
    body.className = "modal__body";
    body.textContent = "结束后无法继续本次对话，记录会保存到训练历史。";

    const actions = document.createElement("div");
    actions.className = "modal__actions";
    const cancel = document.createElement("button");
    cancel.className = "modal__cancel";
    cancel.textContent = "继续调解";
    cancel.addEventListener("click", () => this.close());
    const confirm = document.createElement("button");
    confirm.className = "modal__confirm";
    confirm.textContent = "结束";
    confirm.addEventListener("click", () => {
      this.close();
      if (this.onConfirm) this.onConfirm();
    });
    actions.append(cancel, confirm);

    dialog.append(title, body, actions);
    overlay.appendChild(dialog);
    return overlay;
  }

  open() {
    this._open = true;
    this.element.hidden = false;
  }

  close() {
    this._open = false;
    this.element.hidden = true;
  }
}

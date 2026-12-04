const copy = document.querySelector<HTMLButtonElement>('[data-copy-email]');
const address = document.querySelector<HTMLElement>('[data-contact-email]');
const copyStatus = document.querySelector<HTMLElement>('[data-copy-status]');
if (copy && address && copyStatus) {
  copy.hidden = false;
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(address.textContent?.trim() ?? '');
      copyStatus.textContent = 'Email скопирован.';
    } catch {
      const selection = window.getSelection();
      if (selection) {
        const range = document.createRange();
        range.selectNodeContents(address);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      copyStatus.textContent = 'Скопируйте выделенный адрес вручную.';
    }
  });
}

const form = document.querySelector<HTMLFormElement>('[data-contact-form]');
if (form) enhance(form);

function enhance(form: HTMLFormElement) {
  const contact = form.querySelector<HTMLInputElement>('[name=contact_value]')!;
  const label = form.querySelector<HTMLElement>('[data-contact-value-label]')!;
  const hint = form.querySelector<HTMLElement>('#contact-hint')!;
  const button = form.querySelector<HTMLButtonElement>('button[type=submit]')!;
  const status = form.querySelector<HTMLElement>('[data-contact-status]')!;
  const errorNodes = [...form.querySelectorAll<HTMLElement>('[data-error]')];
  let pending: { content: string; key: string } | undefined;
  let busy = false;
  let accepted = false;
  form.noValidate = true;

  function setContact() {
    const email = new FormData(form).get('contact_method') === 'email';
    contact.type = email ? 'email' : 'text';
    contact.autocomplete = email ? 'email' : 'off';
    contact.inputMode = email ? 'email' : 'text';
    label.textContent = email ? 'Email для ответа' : 'Публичный Telegram';
    hint.textContent = email ? 'Укажите адрес, на который можно ответить.' : 'Укажите @username или ссылку t.me.';
  }
  setContact();

  function showErrors(errors: Record<string, string>) {
    let first: HTMLElement | undefined;
    for (const node of errorNodes) {
      const key = node.dataset.error!;
      const error = typeof errors[key] === 'string' ? errors[key] : '';
      node.hidden = !error;
      node.textContent = error;
      const controls = form.querySelectorAll<HTMLElement>('[name="' + key + '"]');
      controls.forEach(control => {
        if (error) control.setAttribute('aria-invalid', 'true');
        else control.removeAttribute('aria-invalid');
      });
      if (error && !first) first = controls[0];
    }
    return first;
  }

  form.addEventListener('change', event => {
    if ((event.target as HTMLInputElement).name === 'contact_method') setContact();
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (form.hasAttribute('data-contact-closed') || busy || accepted) return;
    showErrors({});
    const data = new FormData(form);
    const values = { ...Object.fromEntries(data), project_types: data.getAll('project_types') };
    const errors: Record<string, string> = {};
    for (const key of ['name', 'contact_value', 'message']) {
      if (!String(data.get(key) ?? '').trim()) errors[key] = 'Заполните это поле.';
    }
    if (!data.get('contact_method')) errors.contact_method = 'Выберите способ связи.';
    if (contact.validity.typeMismatch) errors.contact_value = 'Введите действительный email.';
    if (!values.project_types.length) errors.project_types = 'Выберите хотя бы один вариант.';
    if (!data.has('consent')) errors.consent = 'Подтвердите согласие.';
    const invalid = showErrors(errors);
    if (invalid) {
      status.textContent = 'Проверьте выделенные поля.';
      invalid.focus();
      return;
    }

    busy = true;
    button.disabled = true;
    status.textContent = 'Отправляем заявку…';
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 12000);
    try {
      const content = JSON.stringify(values);
      if (pending?.content !== content) pending = { content, key: crypto.randomUUID() };
      const response = await fetch(form.action, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ ...values, submission_id: pending.key }),
        signal: controller.signal,
      });
      const result = await response.json().catch(() => null);
      if (response.ok && typeof result?.id === 'string' && /^[a-f0-9]{32}$/.test(result.id)) {
        accepted = true;
        status.textContent = 'Заявка принята. Я свяжусь с вами по указанным контактам.';
        status.focus();
        return;
      }
      if (response.status === 422 && result?.errors && typeof result.errors === 'object') {
        status.textContent = 'Проверьте выделенные поля.';
        showErrors(result.errors)?.focus();
      } else if (response.status === 429) {
        status.textContent = 'Слишком много попыток. Попробуйте позже.';
      } else {
        if (response.status === 409) pending = undefined;
        status.textContent = 'Не удалось принять заявку. Ваши ответы сохранены в форме. Попробуйте ещё раз.';
      }
    } catch {
      status.textContent = 'Не удалось связаться с сервером. Проверьте соединение и повторите отправку.';
    } finally {
      clearTimeout(timeout);
      busy = false;
      button.disabled = accepted;
    }
  });
}

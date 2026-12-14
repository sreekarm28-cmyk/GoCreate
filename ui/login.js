const form = document.getElementById('login-form');
const title = document.getElementById('login-title');
const nameField = document.getElementById('login-name');
const submit = document.getElementById('login-submit');
const toggle = document.getElementById('login-toggle');
const statusText = document.getElementById('login-status');
let creatingAccount = false;

toggle.onclick = () => {
  creatingAccount = !creatingAccount;
  title.textContent = submit.textContent = creatingAccount ? 'Create account' : 'Sign in';
  toggle.textContent = creatingAccount ? 'Back to sign in' : 'Create an account';
  nameField.hidden = !creatingAccount;
  form.elements.displayName.required = creatingAccount;
  form.elements.password.autocomplete = creatingAccount ? 'new-password' : 'current-password';
  statusText.textContent = '';
};

form.onsubmit = async event => {
  event.preventDefault();
  submit.disabled = toggle.disabled = true;
  statusText.textContent = '';
  try {
    const response = await fetch(creatingAccount ? '/api/auth/signup' : '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(new FormData(form))),
    });
    if (!response.ok) throw new Error((await response.json()).error);
    location.replace('/');
  } catch (error) {
    statusText.textContent = error.message || 'Could not sign in. Try again.';
    submit.disabled = toggle.disabled = false;
  }
};

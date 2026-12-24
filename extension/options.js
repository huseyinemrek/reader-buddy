// Extension options: connect an Ink Reader server and sign in to its account.
import { connect, forget, readServer, signIn, signOut } from './account.js';
import { extensionLanguage, t } from './words.js';

const $ = id => document.getElementById(id);

document.documentElement.lang = extensionLanguage();
document.title = t('extensionUi.optionsTitle');
$('heading').textContent = t('extensionUi.heading');
$('intro').textContent = t('extensionUi.intro');
$('server-label').textContent = t('extensionUi.serverAddress');
$('address').placeholder = t('extensionUi.addressPlaceholder');
$('connect-btn').textContent = t('extensionUi.connect');
$('email-label').textContent = t('extensionUi.email');
$('password-label').textContent = t('extensionUi.password');
$('signin-btn').textContent = t('extensionUi.signIn');
$('password-note').textContent = t('extensionUi.passwordNote');
$('sign-out').textContent = t('extensionUi.signOut');
$('forget').textContent = t('extensionUi.forget');
$('refresh-hint').textContent = t('extensionUi.refreshHint');

async function show(message = null) {
    const server = await readServer();
    if (server) $('address').value = server.url;
    $('sign-in').hidden = !server?.apiKey || Boolean(server.refreshToken);
    $('sign-out').hidden = !server?.refreshToken;
    $('forget').hidden = !server;
    $('status').textContent = message ?? (
        !server ? t('extensionUi.noServer')
        : server.refreshToken ? t('extensionUi.connectedAccount', { url: server.url, email: server.email })
        : server.apiKey ? t('extensionUi.needsSignIn', { url: server.url })
        : t('extensionUi.connectedNoAuth', { url: server.url })
    );
}

$('server-form').addEventListener('submit', async event => {
    event.preventDefault();
    const typed = $('address').value.trim();
    let origin;
    try { origin = new URL(/^https?:\/\//iu.test(typed) ? typed : `http://${typed}`).origin; }
    catch { return show(t('extensionUi.badAddress')); }
    // Ask permission inside the click handler while it still counts as a user gesture.
    if (!await chrome.permissions.request({ origins: [`${origin}/*`] })) return show(t('extensionUi.permissionDenied'));
    try {
        const needsAuth = await connect(origin);
        await show(needsAuth ? t('extensionUi.needsSignIn', { url: origin }) : null);
    } catch (error) { await show(error.message); }
});

$('sign-in').addEventListener('submit', async event => {
    event.preventDefault();
    try {
        await signIn($('email').value.trim(), $('password').value);
        $('password').value = '';
        await show();
    } catch (error) { await show(error.message); }
});

$('sign-out').addEventListener('click', async () => { await signOut(); await show(); });
$('forget').addEventListener('click', async () => {
    const server = await readServer();
    await forget();
    if (server) await chrome.permissions.remove({ origins: [`${server.url}/*`] }).catch(() => {});
    await show();
});

show();

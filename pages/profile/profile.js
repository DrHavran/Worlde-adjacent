import {
    getSession, getUser, getProfile,
    updateProfile, uploadAvatar, removeAvatar, searchUsers,
    getFollowing, fetchFollowedProfiles, follow, unfollow, logout,
} from '../../supabase/integration.js';

let currentUser = null;
let following = new Set();

const MAX_INPUT_BYTES  = 10 * 1024 * 1024;
const AVATAR_SIZE      = 256;
const MAX_AVATAR_BYTES = 100 * 1024;   // must match the bucket cap

// Blob = upload on save, null = remove on save, undefined = unchanged
let pendingAvatar = undefined;
let previewObjectUrl = null;

const avatarPreview  = document.getElementById('avatar-preview');
const avatarFile     = document.getElementById('avatar-file');
const avatarUploadBtn = document.getElementById('avatar-upload-btn');
const avatarRemoveBtn = document.getElementById('avatar-remove-btn');
const usernameInput  = document.getElementById('username');
const saveProfileBtn = document.getElementById('save-profile');
const profileMsg     = document.getElementById('profile-msg');

const searchInput   = document.getElementById('friend-search');
const searchResults = document.getElementById('search-results');
const friendsList   = document.getElementById('friends-list');

const logoutBtn     = document.getElementById('logout-btn');

// ---------- helpers ----------

function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
}

function showMsg(el, text, kind = 'ok') {
    el.textContent = text;
    el.className = `msg ${kind}`;
    setTimeout(() => {
        if (el.textContent === text) { el.textContent = ''; el.className = 'msg'; }
    }, 4000);
}

function updateAvatarPreview(url) {
    if (previewObjectUrl) {
        URL.revokeObjectURL(previewObjectUrl);
        previewObjectUrl = null;
    }
    avatarPreview.onerror = null;   // reset in case previous src failed
    avatarPreview.src = url || SITE_ICONS.placeholderUser;
    avatarPreview.style.display = '';
}

function previewBlob(blob) {
    const url = URL.createObjectURL(blob);
    updateAvatarPreview(url);   // revokes the previous object URL
    previewObjectUrl = url;
}

function toBlob(canvas, type, quality) {
    return new Promise(resolve => canvas.toBlob(resolve, type, quality));
}

// Center-crop to a square, resize, and compress under the bucket cap
async function processImage(file) {
    if (!file.type.startsWith('image/')) throw new Error('That file is not an image.');
    if (file.size > MAX_INPUT_BYTES) throw new Error('Image is over 10 MB.');

    let bitmap;
    try {
        bitmap = await createImageBitmap(file);
    } catch {
        throw new Error("Couldn't read that image, try JPG or PNG.");
    }

    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = AVATAR_SIZE;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    const side = Math.min(bitmap.width, bitmap.height);
    const sx = (bitmap.width - side) / 2;
    const sy = (bitmap.height - side) / 2;
    ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, AVATAR_SIZE, AVATAR_SIZE);
    bitmap.close();

    let type = 'image/webp';
    let blob = await toBlob(canvas, type, 0.85);
    if (!blob || blob.type !== 'image/webp') {   // Safari may fall back to PNG
        // JPEG has no transparency: paint white behind the image so
        // see-through areas don't turn black
        ctx.globalCompositeOperation = 'destination-over';
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, AVATAR_SIZE, AVATAR_SIZE);
        type = 'image/jpeg';
        blob = await toBlob(canvas, type, 0.85);
    }
    if (blob && blob.size > MAX_AVATAR_BYTES) blob = await toBlob(canvas, type, 0.7);
    if (!blob || blob.size > MAX_AVATAR_BYTES) throw new Error('Image is too large even after compressing.');
    return blob;
}

// Fallback if the URL in the src fails to load
avatarPreview.addEventListener('error', () => {
    avatarPreview.onerror = null;
    if (avatarPreview.src !== SITE_ICONS.placeholderUser) {
        avatarPreview.src = SITE_ICONS.placeholderUser;
    }
});

function rowHtml(user, actionLabel, actionClass) {
    const avatarSrc = user.avatar_url || SITE_ICONS.placeholderUser;
    const avatar = `<img class="result-avatar" src="${escapeHtml(avatarSrc)}" alt="" onerror="this.onerror=null;this.src='${SITE_ICONS.placeholderUser}'">`;
    return `
        <li class="result-row">
            ${avatar}
            <span class="result-name">${escapeHtml(user.username)}</span>
            <button type="button"
                    class="result-btn ${actionClass}"
                    data-id="${user.id}">
                ${actionLabel}
            </button>
        </li>`;
}

// ---------- friends list ----------

async function renderFriendsList() {
    friendsList.innerHTML = '<li class="result-muted">Loading…</li>';
    try {
        const friends = await fetchFollowedProfiles(currentUser.id);
        if (!friends.length) {
            friendsList.innerHTML = '<li class="result-muted">No friends yet — search above to add some.</li>';
            return;
        }
        friendsList.innerHTML = friends
            .map(f => rowHtml(f, 'Unfollow', 'following'))
            .join('');
    } catch (err) {
        friendsList.innerHTML = `<li class="result-muted">${escapeHtml(err.message || 'Failed to load friends')}</li>`;
    }
}

// ---------- init ----------

async function init() {
    const session = await getSession();
    if (!session) {
        window.location.href = '../log-in/login.html';
        return;
    }
    currentUser = await getUser();

    const profile = await getProfile(currentUser.id);
    if (profile) {
        usernameInput.value = profile.username || '';
        updateAvatarPreview(profile.avatar_url);
    } else {
        updateAvatarPreview(null);
    }

    following = await getFollowing(currentUser.id);
    await renderFriendsList();
}

// ---------- profile ----------

avatarUploadBtn.addEventListener('click', () => avatarFile.click());

avatarFile.addEventListener('change', async () => {
    const file = avatarFile.files[0];
    if (!file) return;
    avatarUploadBtn.disabled = true;
    try {
        const blob = await processImage(file);
        pendingAvatar = blob;
        previewBlob(blob);
    } catch (err) {
        showMsg(profileMsg, err.message, 'err');
    } finally {
        avatarUploadBtn.disabled = false;
        avatarFile.value = '';
    }
});

avatarRemoveBtn.addEventListener('click', () => {
    pendingAvatar = null;
    updateAvatarPreview(null);
});

saveProfileBtn.addEventListener('click', async () => {
    const username = usernameInput.value.trim();

    if (username.length < 3 || username.length > 20) {
        showMsg(profileMsg, 'Username must be 3–20 characters.', 'err');
        return;
    }

    const updates = { username };
    saveProfileBtn.disabled = true;
    try {
        if (pendingAvatar instanceof Blob) {
            updates.avatar_url = await uploadAvatar(currentUser.id, pendingAvatar);
        } else if (pendingAvatar === null) {
            await removeAvatar(currentUser.id);
            updates.avatar_url = null;
        }
        await updateProfile(currentUser.id, updates);
        pendingAvatar = undefined;
        if (updates.avatar_url) updateAvatarPreview(updates.avatar_url);
        showMsg(profileMsg, 'Saved!', 'ok');
    } catch (err) {
        if (err.code === '23505') showMsg(profileMsg, 'Username already taken.', 'err');
        else if (/payload too large|exceeded the maximum allowed size|mime type/i.test(err.message || '')) {
            showMsg(profileMsg, 'Image too large or unsupported format.', 'err');
        }
        else showMsg(profileMsg, err.message || 'Failed to save.', 'err');
    } finally {
        saveProfileBtn.disabled = false;
    }
});

// ---------- friend search ----------

let searchTimeout = null;
searchInput.addEventListener('input', () => {
    clearTimeout(searchTimeout);
    const q = searchInput.value.trim();
    if (q.length < 2) { searchResults.innerHTML = ''; return; }
    searchTimeout = setTimeout(() => doSearch(q), 300);
});

async function doSearch(query) {
    searchResults.innerHTML = '<li class="result-muted">Searching…</li>';
    try {
        const users = await searchUsers(query);
        const others = users.filter(u => u.id !== currentUser.id);
        if (!others.length) {
            searchResults.innerHTML = '<li class="result-muted">No users found.</li>';
            return;
        }
        searchResults.innerHTML = others.map(u => {
            const isFollowing = following.has(u.id);
            return rowHtml(u, isFollowing ? 'Following' : 'Follow', isFollowing ? 'following' : '');
        }).join('');
    } catch (err) {
        searchResults.innerHTML = `<li class="result-muted">${escapeHtml(err.message || 'Search failed')}</li>`;
    }
}

// ---------- follow / unfollow ----------

async function toggleFollow(btn) {
    const id = btn.dataset.id;
    const isFollowing = following.has(id);
    btn.disabled = true;
    try {
        if (isFollowing) {
            await unfollow(currentUser.id, id);
            following.delete(id);
            btn.textContent = 'Follow';
            btn.classList.remove('following');
        } else {
            await follow(currentUser.id, id);
            following.add(id);
            btn.textContent = 'Following';
            btn.classList.add('following');
        }
        await renderFriendsList();
        const q = searchInput.value.trim();
        if (q.length >= 2) await doSearch(q);
    } catch (err) {
        alert(err.message || 'Failed to update follow');
    } finally {
        btn.disabled = false;
    }
}

searchResults.addEventListener('click', (e) => {
    const btn = e.target.closest('.result-btn');
    if (btn) toggleFollow(btn);
});

friendsList.addEventListener('click', (e) => {
    const btn = e.target.closest('.result-btn');
    if (btn) toggleFollow(btn);
});

// ---------- logout ----------

logoutBtn.addEventListener('click', async () => {
    await logout();
    window.location.href = '../../index.html';
});

// ---------- change password ----------

document.getElementById('change-password-btn').addEventListener('click', () => {
    window.location.href = '../change-password/change-password.html';
});

// ---------- go ----------

init();
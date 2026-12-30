import { groupRows, matchesRow, allChatsSetting } from './model.mjs';

const KEY = 'eurekaCharacterChatFolders';
const LIMIT_KEY = 'recentChatsSettings';
const states = new Map();
let context;
let settings;
let observer;
let timer;
let stopped = false;
let serial = 0;
let refreshPromise;

function save() {
    context.saveSettingsDebounced();
}

function loadSettings() {
    context = SillyTavern.getContext();
    const stored = context.extensionSettings[KEY];
    settings = stored && typeof stored === 'object' ? stored : {};
    settings.enabled = settings.enabled !== false;
    settings.allChats = settings.allChats !== false;
    settings.sort = settings.sort === 'name' ? 'name' : 'recent';
    if (!settings.closed || typeof settings.closed !== 'object' || Array.isArray(settings.closed)) settings.closed = {};
    context.extensionSettings[KEY] = settings;
}

/** Back up and restore the native limit, including an originally absent value. */
function syncNativeLimit() {
    const storage = context.accountStorage;
    const current = storage.getItem(LIMIT_KEY);
    if (settings.enabled && settings.allChats && !stopped) {
        if (settings.limitApplied === current) return false;
        // A native settings edit while active becomes the new value to restore.
        settings.limitBackup = current;
        settings.limitApplied = allChatsSetting(current);
        storage.setItem(LIMIT_KEY, settings.limitApplied);
        save();
        return current !== settings.limitApplied;
    }
    if (!Object.hasOwn(settings, 'limitApplied')) return false;
    let changed = false;
    if (current === settings.limitApplied) {
        if (settings.limitBackup === null) storage.removeItem(LIMIT_KEY);
        else storage.setItem(LIMIT_KEY, settings.limitBackup);
        changed = true;
    }
    delete settings.limitBackup;
    delete settings.limitApplied;
    save();
    return changed;
}

async function refreshWelcome() {
    if (refreshPromise) return refreshPromise;
    if (!document.querySelector('#chat .welcomePanel') || context.getCurrentChatId() !== undefined) return;
    refreshPromise = (async () => {
        const { openWelcomeScreen } = await import('/scripts/welcome-screen.js');
        if (document.querySelector('#chat .welcomePanel') && context.getCurrentChatId() === undefined) {
            await openWelcomeScreen({ force: true });
        }
    })().catch(error => console.error('[角色聊天分组] 刷新列表失败', error))
        .finally(() => { refreshPromise = undefined; schedule(); });
    return refreshPromise;
}

function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

function button(text, action) {
    const node = element('button', 'menu_button ecg-button', text);
    node.type = 'button';
    node.addEventListener('click', event => { event.stopPropagation(); action(); });
    return node;
}

function setClosed(group, closed) {
    settings.closed[group.key] = closed;
    group.details.open = !closed;
}

function isClosed(group) {
    if (Object.hasOwn(settings.closed, group.key)) return settings.closed[group.key] !== false;
    // Preserve the old view preference until each card gets its own saved state.
    const legacyKey = JSON.stringify([group.isGroup ? 'group' : 'character', group.name]);
    return settings.closed[legacyKey] !== false;
}

function filter(state) {
    const query = state.search.value.trim();
    let count = 0;
    let categories = 0;
    for (const group of state.groups) {
        let shown = 0;
        for (const row of group.rows) {
            const match = !query || matchesRow(row, query, group.name);
            row.classList.toggle('ecg-filtered', !match);
            if (match) shown++;
        }
        group.details.classList.toggle('ecg-filtered', shown === 0);
        group.count.textContent = query ? `${shown} / ${group.rows.length} 条` : `${group.rows.length} 条`;
        group.details.open = query ? shown > 0 : !isClosed(group);
        count += shown;
        if (shown) categories++;
    }
    state.status.textContent = `${categories} 个分类 · ${count} 条聊天`;
    state.empty.hidden = count !== 0;
}

function build(list, rows) {
    const state = { list, rows, groups: [], toolbar: element('div', 'ecg-toolbar') };
    const heading = element('div', 'ecg-heading');
    heading.append(element('strong', '', '按角色分组'));
    state.status = element('span', 'ecg-status');
    heading.append(state.status);
    state.toolbar.append(heading);

    const controls = element('div', 'ecg-controls');
    state.search = element('input', 'text_pole ecg-search');
    state.search.type = 'search';
    state.search.placeholder = '搜索角色、角色卡或聊天名称';
    state.search.setAttribute('aria-label', '搜索角色、角色卡或聊天名称');
    state.search.addEventListener('input', () => filter(state));
    state.search.addEventListener('keydown', event => event.stopPropagation());
    controls.append(state.search);
    const sort = element('select', 'text_pole ecg-sort');
    sort.setAttribute('aria-label', '角色分类排序');
    for (const [value, text] of [['recent', '最近活跃'], ['name', '角色名称']]) {
        const option = element('option', '', text);
        option.value = value;
        sort.append(option);
    }
    sort.value = settings.sort;
    sort.addEventListener('change', () => {
        settings.sort = sort.value;
        save();
        sortAll();
        mountSettings();
    });
    controls.append(sort);
    controls.append(button('全部展开', () => {
        state.groups.forEach(group => setClosed(group, false));
        save();
    }));
    controls.append(button('全部折叠', () => {
        state.groups.forEach(group => setClosed(group, true));
        save();
    }));
    controls.append(button('时间列表', () => update('enabled', false)));
    state.toolbar.append(controls);
    state.empty = element('div', 'ecg-empty', '没有匹配的聊天');
    state.empty.hidden = true;
    state.toolbar.append(state.empty);
    list.before(state.toolbar);
    list.classList.add('ecg-grouped');

    const more = list.querySelector(':scope > .showMoreChats');
    for (const group of groupRows(rows, settings.sort)) {
        group.details = element('details', 'ecg-group');
        group.details.setAttribute('role', 'listitem');
        group.details.dataset.cardKey = group.key;
        const summary = element('summary', 'ecg-summary');
        summary.append(element('span', 'ecg-chevron', '›'));
        const avatar = group.rows[0].querySelector('.avatar img');
        if (avatar) {
            const img = element('img', 'ecg-avatar');
            img.src = avatar.src;
            img.alt = '';
            img.loading = 'lazy';
            summary.append(img);
        }
        const title = element('span', 'ecg-title');
        title.append(element('strong', 'ecg-name', `${group.isGroup ? '群聊 · ' : ''}${group.name}`));
        if (group.sameName && group.cardLabel) {
            const label = `${group.isGroup ? '群聊编号' : '角色卡'}：${group.cardLabel}`;
            title.append(element('small', 'ecg-card-label', label));
            summary.title = label;
        }
        summary.append(title);
        group.count = element('span', 'ecg-count', `${group.rows.length} 条`);
        summary.append(group.count);
        const body = element('div', 'ecg-rows');
        body.id = `ecg-rows-${++serial}`;
        body.setAttribute('role', 'list');
        body.setAttribute('aria-label', `${group.name}${group.sameName ? `（${group.cardLabel}）` : ''}的聊天记录`);
        summary.setAttribute('aria-controls', body.id);
        body.append(...group.rows);
        group.details.append(summary, body);
        group.details.open = !isClosed(group);
        summary.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();
            setClosed(group, group.details.open);
            save();
        });
        list.insertBefore(group.details, more);
        state.groups.push(group);
    }
    states.set(list, state);
    filter(state);
}

function restore(state) {
    const more = state.list.querySelector(':scope > .showMoreChats');
    // Move original nodes back in their original order; keep their native handlers.
    for (const row of state.rows) {
        if (!state.list.contains(row)) continue;
        row.classList.remove('ecg-filtered');
        state.list.insertBefore(row, more);
    }
    state.groups.forEach(group => group.details.remove());
    state.toolbar.remove();
    state.list.classList.remove('ecg-grouped');
    states.delete(state.list);
}

function sortAll() {
    // Reorder the existing folders, preserving native nodes, search and open state.
    for (const state of states.values()) {
        const byKey = new Map(state.groups.map(group => [group.key, group]));
        state.groups = groupRows(state.rows, settings.sort).map(group => byKey.get(group.key));
        const more = state.list.querySelector(':scope > .showMoreChats');
        for (const group of state.groups) state.list.insertBefore(group.details, more);
        state.toolbar.querySelector('.ecg-sort').value = settings.sort;
    }
}

function reconcile() {
    if (stopped) return;
    for (const [list] of states) if (!list.isConnected) states.delete(list);
    for (const list of document.querySelectorAll('#chat .welcomePanel .recentChatList')) {
        if (settings.enabled) {
            list.parentElement.querySelector(':scope > .ecg-enable')?.remove();
            if (states.has(list)) continue;
            const rows = [...list.querySelectorAll('.recentChat')];
            if (rows.length) build(list, rows);
        } else {
            if (states.has(list)) restore(states.get(list));
            if (!list.parentElement.querySelector(':scope > .ecg-enable')) {
                const enable = button('按角色分组', () => update('enabled', true));
                enable.classList.add('ecg-enable');
                list.before(enable);
            }
        }
    }
}

function schedule() {
    clearTimeout(timer);
    if (!stopped) timer = setTimeout(reconcile, 50);
}

async function update(key, value) {
    settings[key] = value;
    save();
    const limitChanged = syncNativeLimit();
    if (!settings.enabled) [...states.values()].forEach(restore);
    reconcile();
    mountSettings();
    if (limitChanged) await refreshWelcome();
}

function mountSettings() {
    const host = document.getElementById('extensions_settings2') || document.getElementById('extensions_settings');
    if (!host) return;
    let panel = document.getElementById('ecg-settings');
    if (panel) {
        panel.querySelector('[data-option="enabled"]').checked = settings.enabled;
        panel.querySelector('[data-option="allChats"]').checked = settings.allChats;
        return;
    }
    panel = element('div', 'ecg-settings');
    panel.id = 'ecg-settings';
    const drawer = element('div', 'inline-drawer');
    const header = element('div', 'inline-drawer-toggle inline-drawer-header');
    header.append(
        element('b', '', '角色聊天分组 · Eureka'),
        element('div', 'inline-drawer-icon fa-solid fa-circle-chevron-down down'),
    );
    const content = element('div', 'inline-drawer-content');
    const controls = element('div', 'flex-container flexFlowColumn');
    for (const [key, text] of [['enabled', '按每张角色卡分类聊天'], ['allChats', '收录全部聊天（首次载入可能较慢）']]) {
        const label = element('label', 'checkbox_label');
        const input = element('input', 'checkbox');
        input.type = 'checkbox';
        input.id = `ecg-option-${key}`;
        input.dataset.option = key;
        input.checked = settings[key];
        input.addEventListener('change', () => update(key, input.checked));
        label.htmlFor = input.id;
        label.append(input, element('span', '', text));
        controls.append(label);
    }
    controls.append(element('small', 'notes', '点击角色名展开或折叠。每张角色卡各占一组；同名卡会显示角色卡标记，折叠状态分别保存。群聊也分别归档。'));
    content.append(controls);
    drawer.append(header, content);
    panel.append(drawer);
    host.append(panel);
}

export async function onDisable() {
    if (!context) loadSettings();
    stopped = true;
    clearTimeout(timer);
    observer?.disconnect();
    const limitChanged = syncNativeLimit();
    [...states.values()].forEach(restore);
    document.querySelectorAll('.ecg-enable, #ecg-settings').forEach(node => node.remove());
    if (limitChanged) await refreshWelcome();
}

export async function onEnable() {
    stopped = false;
    if (!context) loadSettings();
    const limitChanged = syncNativeLimit();
    start();
    if (limitChanged) await refreshWelcome();
}

function start() {
    if (!context) loadSettings();
    syncNativeLimit();
    mountSettings();
    const chat = document.getElementById('chat');
    if (!observer && chat) {
        observer = new MutationObserver(schedule);
    }
    if (chat) observer?.observe(chat, { childList: true, subtree: true });
    reconcile();
}

loadSettings();
// Apply before the welcome screen's native fetch so that older characters appear too.
syncNativeLimit();
start();
context.eventSource.on(context.eventTypes.APP_READY, () => {
    if (stopped) return;
    start();
});

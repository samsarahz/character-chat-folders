/** A card's avatar filename is its identity in native recent-chat rows. */
export function groupRows(rows, sort = 'recent') {
    const groups = new Map();
    for (const [index, row] of rows.entries()) {
        const name = row.querySelector('.characterName')?.textContent.trim()
            || row.querySelector('.avatar img')?.alt?.trim() || '未命名角色';
        const groupId = row.getAttribute('data-group') || '';
        const avatar = row.getAttribute('data-avatar') || '';
        const isGroup = Boolean(groupId);
        // Never merge unidentified rows just because their display names match.
        const key = JSON.stringify(groupId ? ['group-id', groupId]
            : avatar ? ['card', avatar] : ['unidentified', row.getAttribute('data-file') || '', index]);
        if (!groups.has(key)) groups.set(key, {
            key, name, isGroup, avatar, groupId,
            cardLabel: isGroup ? groupId : avatar.replace(/\.png$/i, ''), rows: [],
        });
        groups.get(key).rows.push(row);
    }
    const result = [...groups.values()];
    const nameCounts = new Map();
    for (const group of result) {
        const nameKey = JSON.stringify([group.isGroup, group.name]);
        nameCounts.set(nameKey, (nameCounts.get(nameKey) || 0) + 1);
    }
    for (const group of result) group.sameName = nameCounts.get(JSON.stringify([group.isGroup, group.name])) > 1;
    // Input order is SillyTavern's native order: pinned first, then recent.
    if (sort === 'name') result.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true }));
    return result;
}

export function matchesRow(row, query, name) {
    const text = `${name}\n${row.getAttribute('data-file') || ''}\n${row.getAttribute('data-avatar') || ''}\n${row.getAttribute('data-group') || ''}`.toLocaleLowerCase();
    return text.includes(query.trim().toLocaleLowerCase());
}

/** Keep all native settings intact except the number of records requested. */
export function allChatsSetting(raw) {
    let value;
    try { value = JSON.parse(raw); } catch { /* Fall back to native defaults. */ }
    if (!value || typeof value !== 'object' || Array.isArray(value)) value = {};
    return JSON.stringify({ ...value, maxDisplayed: Number.MAX_SAFE_INTEGER });
}

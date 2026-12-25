// js/ui-dashboard.js
import {
    appData, addVerseToState, updateVerseInState, deleteVerseFromState, restoreVerseToState,
    editingVerseId, setEditingVerseId, pendingVerseData, setPendingVerseData
} from './core.js';
import { saveToStorage } from './storage.js';
import { calculateSRSDates, generateICSFile, getDynamicLimit } from './srs-engine.js';
import { getLocalDateISO, showToast, getLevelInfo } from './utils.js';
import { startFlashcardFromDash } from './flashcard.js';

// --- HELPER: SEMÁFORO UNIFICADO (Guarda 1 Radar + Guarda 2 Cadência + Atrasos) ---
export function evaluatePlantingState() {
    const todayStr = getLocalDateISO(new Date());
    const todayObj = new Date(todayStr + 'T00:00:00');
    const yesterdayObj = new Date(todayObj);
    yesterdayObj.setDate(yesterdayObj.getDate() - 1);
    const yesterdayStr = getLocalDateISO(yesterdayObj);

    const interval = appData.settings?.planInterval || 1;
    const limit = getDynamicLimit(appData);
    const loadMap = getCurrentLoadMap();

    // Contabiliza atrasos pendentes e pendências de hoje (sem duplicação)
    const overdueIds = new Set();
    let pendingOverdueCount = 0;
    let totalOverdueCount = 0;

    appData.verses.forEach(v => {
        const pastDates = v.dates.filter(d => d < todayStr);
        if (pastDates.length === 0) return;

        const lastInt = v.lastInteraction || '0000-00-00';
        const unmetDeadlines = pastDates.filter(d => d > lastInt);
        const isScheduledToday = v.dates.includes(todayStr);
        const isRecoveredLegacy = (v.lastInteraction === todayStr) && !isScheduledToday;

        if (unmetDeadlines.length > 0 || isRecoveredLegacy) {
            overdueIds.add(v.id);
            totalOverdueCount++;
            if (unmetDeadlines.length > 0) pendingOverdueCount++;
        }
    });

    let totalTodayCount = 0;
    let pendingTodayCount = 0;
    appData.verses.forEach(v => {
        if (!v.dates.includes(todayStr) || overdueIds.has(v.id)) return;
        totalTodayCount++;
        if (v.lastInteraction !== todayStr) pendingTodayCount++;
    });

    const isDayComplete = (totalOverdueCount + totalTodayCount > 0) && pendingOverdueCount === 0 && pendingTodayCount === 0;

    // GUARDA 1: Capacidade do Radar para iniciar hoje
    const projectedToday = calculateSRSDates(todayStr);
    const isRadarSafe = !projectedToday.some(d => (loadMap[d] || 0) >= limit);

    // GUARDA 2: Cadência do perfil de ritmo
    let addedToday = 0;
    let addedYesterday = 0;
    appData.verses.forEach(v => {
        if (v.startDate === todayStr) addedToday++;
        if (v.startDate === yesterdayStr) addedYesterday++;
    });

    let isCadenceSafe = false;
    let minCadenceOffset = 0;
    let cadenceReason = '';

    if (interval === 1) {
        isCadenceSafe = addedToday < 2;
        minCadenceOffset = isCadenceSafe ? 0 : 1;
        if (!isCadenceSafe) cadenceReason = 'Limite de 2 novos versículos hoje atingido (Ritmo Intenso).';
    } else if (interval === 2) {
        isCadenceSafe = addedToday < 1;
        minCadenceOffset = isCadenceSafe ? 0 : 1;
        if (!isCadenceSafe) cadenceReason = 'Limite de 1 novo versículo hoje atingido (Ritmo Moderado).';
    } else {
        isCadenceSafe = (addedToday === 0 && addedYesterday === 0);
        minCadenceOffset = addedToday > 0 ? 2 : (addedYesterday > 0 ? 1 : 0);
        if (!isCadenceSafe) {
            cadenceReason = addedToday > 0
                ? 'Dia de descanso após cadastro hoje (Ritmo Leve).'
                : 'Dia de descanso após cadastro ontem (Ritmo Leve).';
        }
    }

    // Busca próxima janela segura a partir de minCadenceOffset (evita "0 dias" / null inválido)
    let bestDateISO = null;
    let diffDays = 0;
    for (let offset = minCadenceOffset; offset < 60; offset++) {
        const candidate = new Date(todayObj);
        candidate.setDate(candidate.getDate() + offset);
        const testISO = getLocalDateISO(candidate);
        const projected = calculateSRSDates(testISO);
        const hasConflict = projected.some(d => (loadMap[d] || 0) >= limit);
        if (!hasConflict) {
            bestDateISO = testISO;
            diffDays = offset;
            break;
        }
    }

    const canPlantToday = isRadarSafe && isCadenceSafe;
    let blockReason = '';
    if (!isRadarSafe) {
        blockReason = 'Agenda futura no limite. Priorize as revisões atuais.';
    } else if (!isCadenceSafe) {
        blockReason = cadenceReason;
    }

    return {
        todayStr,
        interval,
        limit,
        isRadarSafe,
        isCadenceSafe,
        minCadenceOffset,
        canPlantToday,
        blockReason,
        bestDateISO,
        diffDays,
        pendingOverdueCount,
        pendingTodayCount,
        totalOverdueCount,
        totalTodayCount,
        isDayComplete
    };
}

// --- LOGICA DO ACCORDION (INPUT SECTION) ---
export function toggleInputSection() {
    const section = document.getElementById('inputSection');
    if (section) section.classList.toggle('collapsed');
}

// --- RADAR & CALENDÁRIO ---
export function updateRadar() {
    const grid = document.getElementById('calendarGrid');
    if (!grid) return;

    grid.innerHTML = '';

    const startDateEl = document.getElementById('startDate');
    const startDateInput = startDateEl ? startDateEl.value : null;
    const currentPreviewDates = startDateInput ? calculateSRSDates(startDateInput) : [];

    const loadMap = getCurrentLoadMap();

    const refEl = document.getElementById('ref');
    const isPreviewActive = refEl && refEl.value.trim() !== '';

    if (isPreviewActive) {
        currentPreviewDates.forEach(d => {
            loadMap[d] = (loadMap[d] || 0) + 1;
        });
    }

    // Ponto de alerta no #btnRadar reflete APENAS revisões pendentes reais de hoje (sem rascunho)
    const todayStr = getLocalDateISO(new Date());
    const pendingTodayReal = appData.verses.filter(v =>
        v.dates.includes(todayStr) && v.lastInteraction !== todayStr
    ).length;

    const radarBtn = document.getElementById('btnRadar');
    if (radarBtn) {
        if (pendingTodayReal > 0) {
            radarBtn.classList.add('has-alert');
            const label = pendingTodayReal === 1 ? '1 revisão pendente hoje' : `${pendingTodayReal} revisões pendentes hoje`;
            radarBtn.title = `Agenda de revisões · ${label}`;
            radarBtn.setAttribute('aria-label', `Agenda de revisões (${label})`);
        } else {
            radarBtn.classList.remove('has-alert');
            radarBtn.title = 'Agenda de revisões (63 dias)';
            radarBtn.setAttribute('aria-label', 'Agenda de revisões (63 dias)');
        }
    }

    const monthShort = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
    const maxLimit = getDynamicLimit(appData);
    const safeLimit = Math.max(1, Math.floor(maxLimit * 0.5));
    const today = new Date();

    for (let i = 0; i < 63; i++) {
        const d = new Date(today);
        d.setDate(d.getDate() + i);
        const dateStr = getLocalDateISO(d);
        const count = loadMap[dateStr] || 0;

        const isInteractive = count > 0;
        const cell = document.createElement(isInteractive ? 'button' : 'div');
        cell.className = 'day-cell';
        if (isInteractive) {
            cell.type = 'button';
            cell.classList.add('is-interactive');
        }
        if (i === 0) cell.classList.add('is-today');

        const dayNum = d.getDate();
        const dayLabel = dayNum.toString().padStart(2, '0');
        const monthTag = (i === 0 || dayNum === 1) ? ` ${monthShort[d.getMonth()]}` : '';
        const dateBR = `${dayLabel}/${(d.getMonth() + 1).toString().padStart(2, '0')}`;

        if (isInteractive) {
            const revLabel = count === 1 ? '1 revisão' : `${count} revisões`;
            cell.title = `${dateBR} · ${revLabel}`;
            cell.setAttribute('aria-label', `${dateBR}: ${revLabel}`);
            cell.onclick = () => {
                if (window.closeRadarModal) window.closeRadarModal();
                if (window.openDailyReview) window.openDailyReview(dateStr);
            };
        } else {
            cell.title = `${dateBR} · sem revisões`;
        }

        if (count === 0) cell.classList.add('load-0');
        else if (count <= safeLimit) cell.classList.add('load-low');
        else if (count < maxLimit) cell.classList.add('load-med');
        else cell.classList.add('load-high');

        if (isPreviewActive && currentPreviewDates.includes(dateStr)) {
            cell.classList.add('is-preview');
        }

        cell.innerHTML = `<span class="day-num">${dayLabel}${monthTag ? `<em class="day-month">${monthTag}</em>` : ''}</span><strong>${count > 0 ? `${count} rev.` : ''}</strong>`;
        grid.appendChild(cell);
    }
}

// --- DASHBOARD RENDER ---
export function renderDashboard() {
    const todayDash = document.getElementById('todayDashboard');
    const todayList = document.getElementById('todayList');
    const todayCount = document.getElementById('todayCount');
    const todaySubtitle = document.getElementById('todaySubtitle');
    const overduePanel = document.getElementById('overduePanel');
    const overdueList = document.getElementById('overdueList');

    const delayBadge = document.getElementById('delayBadge');
    const delayCount = document.getElementById('delayCount');

    if (!todayDash || !todayList) return;

    const todayStr = getLocalDateISO(new Date());
    const todayDateObj = new Date(todayStr + 'T00:00:00');

    let maxDelayDays = 0;
    let criticalOverdueCount = 0;
    let pendingOverdueCount = 0;

    const overdueVerses = appData.verses.filter(v => {
        const pastDates = v.dates.filter(d => d < todayStr);
        if (pastDates.length === 0) return false;

        const lastInt = v.lastInteraction || '0000-00-00';
        const unmetDeadlines = pastDates.filter(scheduledDate => scheduledDate > lastInt);

        const isScheduledForToday = v.dates.includes(todayStr);
        const isRecoveredLegacy = (v.lastInteraction === todayStr) && !isScheduledForToday;

        if (unmetDeadlines.length > 0 || isRecoveredLegacy) {
            const referenceDateStr = unmetDeadlines.length > 0 ? unmetDeadlines[0] : pastDates[pastDates.length - 1];
            const missedDateObj = new Date(referenceDateStr + 'T00:00:00');
            const diffTime = Math.abs(todayDateObj - missedDateObj);
            const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
            const isRecoveredToday = (unmetDeadlines.length === 0 && isRecoveredLegacy);

            if (!isRecoveredToday) {
                pendingOverdueCount++;
                if (diffDays > maxDelayDays) maxDelayDays = diffDays;
                if (diffDays > 3) criticalOverdueCount++;
            }

            v._displayMissedDate = referenceDateStr.split('-').reverse().join('/');
            v._displayDelayDays = diffDays;
            v._isRecoveredToday = isRecoveredToday;
            return true;
        }
        return false;
    }).sort((a, b) => {
        if (a._isRecoveredToday !== b._isRecoveredToday) return a._isRecoveredToday ? 1 : -1;
        return b._displayDelayDays - a._displayDelayDays;
    });

    if (delayBadge && delayCount) {
        if (maxDelayDays > 0) {
            delayBadge.style.display = 'inline-flex';
            delayCount.innerText = `${maxDelayDays}d de atraso`;
        } else {
            delayBadge.style.display = 'none';
        }
    }

    // Exclui IDs atrasados de #todayList para evitar duplicação na tela
    const overdueIds = new Set(overdueVerses.map(v => v.id));
    const todayVerses = appData.verses.filter(v => v.dates.includes(todayStr) && !overdueIds.has(v.id));

    const checkIcon = `<svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>`;
    const alertIcon = `<svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`;
    const calendarIcon = `<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>`;

    if (overdueVerses.length > 0 && overduePanel) {
        overduePanel.style.display = 'block';

        const overdueCountLabel = pendingOverdueCount === 0
            ? '✓ Recuperados'
            : (pendingOverdueCount === 1 ? '1 pendente' : `${pendingOverdueCount} pendentes`);

        const showRescue = (criticalOverdueCount >= 1 || pendingOverdueCount >= 3);
        const headerActionsHTML = showRescue
            ? `
                <div class="rescue-header-actions">
                    <button type="button" class="btn-rescue" onclick="window.handleRescueOperation()" title="Redistribuir atrasos nos próximos dias livres">
                        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 2v6h6M21.5 22v-6h-6"/><path d="M22 11.5A10 10 0 0 0 3.2 7.2M2 12.5a10 10 0 0 0 18.8 4.2"/></svg>
                        <span>Redistribuir atrasos</span>
                    </button>
                    <div class="dash-count is-crimson" id="overdueCount">${overdueCountLabel}</div>
                </div>
            `
            : `<div class="dash-count is-crimson${pendingOverdueCount === 0 ? ' is-complete' : ''}" id="overdueCount">${overdueCountLabel}</div>`;

        const headerEl = overduePanel.querySelector('.dash-header');
        if (headerEl) {
            const subCopy = pendingOverdueCount === 0
                ? 'Todos os atrasos foram revisitados hoje'
                : 'Recupere estes versículos primeiro';
            headerEl.innerHTML = `
                <div class="overdue-title-group">
                    <h2>Atrasados</h2>
                    <small>${subCopy}</small>
                </div>
                ${headerActionsHTML}
            `;
        }

        if (overdueList) {
            overdueList.innerHTML = overdueVerses.map(v => {
                const touchedToday = v.lastInteraction === todayStr;
                const count = touchedToday ? (v.interactionCount || 0) : 0;
                const isDoneSuccess = v._isRecoveredToday && count > 0;
                const isHardToday = v._isRecoveredToday && count === 0;

                let stateClass = '';
                let metaText = `${v._displayDelayDays}d de atraso`;
                let statusHTML = `<span class="dash-status is-overdue">${alertIcon} Recuperar →</span>`;

                if (isDoneSuccess) {
                    stateClass = 'is-done';
                    metaText = `Original: ${v._displayMissedDate}`;
                    statusHTML = `<span class="dash-status is-done">${checkIcon} Recuperado · ${count}×</span>`;
                } else if (isHardToday) {
                    stateClass = 'is-hard-today';
                    metaText = `Original: ${v._displayMissedDate}`;
                    statusHTML = `<span class="dash-status is-hard">Reforço agendado</span>`;
                }

                return `
                    <div class="dash-item-wrap">
                        <div class="dash-swipe-underlay" aria-hidden="true">Conferir resposta →</div>
                        <div class="dash-item is-overdue-row ${stateClass}" data-id="${v.id}">
                            <div class="dash-item-main">
                                <strong class="scripture-ref">${v.ref}</strong>
                                <span class="dash-item-meta">${calendarIcon} ${v._isRecoveredToday ? metaText : `${v._displayMissedDate} · ${metaText}`}</span>
                            </div>
                            <div class="dash-item-aside">
                                <button type="button" class="dash-quick-answer" data-action="quick-answer" title="Ir direto para a resposta">Resposta</button>
                                ${statusHTML}
                            </div>
                        </div>
                    </div>
                `;
            }).join('');
        }
    } else if (overduePanel) {
        overduePanel.style.display = 'none';
    }

    // Revisão de hoje
    const pendingTodayCount = todayVerses.filter(v => v.lastInteraction !== todayStr).length;
    const isTodayComplete = todayVerses.length > 0 && pendingTodayCount === 0;

    todayDash.style.display = 'block';
    if (todayCount) {
        if (todayVerses.length === 0) {
            todayCount.innerText = 'Dia livre';
            todayCount.className = 'dash-count is-muted';
        } else if (isTodayComplete) {
            todayCount.innerText = '✓ Concluída';
            todayCount.className = 'dash-count is-complete';
        } else {
            todayCount.innerText = pendingTodayCount === 1 ? '1 pendente' : `${pendingTodayCount} pendentes`;
            todayCount.className = 'dash-count';
        }
    }

    if (todaySubtitle) {
        if (todayVerses.length === 0) {
            todaySubtitle.innerText = 'Nenhuma revisão agendada para hoje.';
        } else if (isTodayComplete) {
            todaySubtitle.innerText = 'Todas as revisões de hoje foram praticadas.';
        } else {
            todaySubtitle.innerText = 'Recordação ativa · toque para praticar';
        }
    }

    if (todayVerses.length === 0) {
        todayList.innerHTML = `<div class="dash-empty-state">Tudo em dia. Nenhuma revisão pendente para hoje.</div>`;
    } else {
        const showTouchHint = localStorage.getItem('neuroBibleSwipeDiscovered') !== 'true';
        const rowsHTML = todayVerses.map(v => {
            const touchedToday = v.lastInteraction === todayStr;
            const count = touchedToday ? (v.interactionCount || 0) : 0;
            const isDoneSuccess = touchedToday && count > 0;
            const isHardToday = touchedToday && count === 0;

            let stateClass = '';
            let statusHTML = `<span class="dash-status is-pending">Revisar →</span>`;

            if (isDoneSuccess) {
                stateClass = 'is-done';
                statusHTML = `<span class="dash-status is-done">${checkIcon} Revisado · ${count}×</span>`;
            } else if (isHardToday) {
                stateClass = 'is-hard-today';
                statusHTML = `<span class="dash-status is-hard">Reforço agendado</span>`;
            }

            return `
                <div class="dash-item-wrap">
                    <div class="dash-swipe-underlay" aria-hidden="true">Conferir resposta →</div>
                    <div class="dash-item ${stateClass}" data-id="${v.id}">
                        <div class="dash-item-main">
                            <strong class="scripture-ref">${v.ref}</strong>
                            <span class="dash-item-meta">${isDoneSuccess ? 'Praticado hoje' : (isHardToday ? 'Volta em breve para reforço' : 'Evocação ativa')}</span>
                        </div>
                        <div class="dash-item-aside">
                            <button type="button" class="dash-quick-answer" data-action="quick-answer" title="Ir direto para a resposta">Resposta</button>
                            ${statusHTML}
                        </div>
                    </div>
                </div>
            `;
        }).join('');

        const hintHTML = showTouchHint
            ? `<p class="swipe-hint-inline">Dica: deslize um versículo para ir direto à resposta.</p>`
            : '';

        todayList.innerHTML = rowsHTML + hintHTML;
    }

    renderFavorableDayCard();
    initDashboardInteractions();
    maybeShowSwipeHint(todayVerses.length + overdueVerses.length);
}

let lastSwipeTimestamp = 0;
let swipeHintShownThisSession = false;

function initDashboardInteractions() {
    const containers = [
        document.getElementById('todayList'),
        document.getElementById('overdueList')
    ];

    const DEADZONE_PX = 10;
    const SWIPE_THRESHOLD_PX = 75;
    const MAX_TRANSLATE_PX = 110;

    containers.forEach(container => {
        if (!container || container.dataset.swipeBound === 'true') return;
        container.dataset.swipeBound = 'true';

        let activeItem = null;
        let activeWrap = null;
        let activePointerId = null;
        let startX = 0;
        let startY = 0;
        let currentDeltaX = 0;
        let isHorizontalSwipe = null;
        let hasVibrated = false;

        const resetSwipeVisuals = () => {
            if (activeWrap) activeWrap.style.setProperty('--swipe-progress', '0');
            if (!activeItem) return;
            activeItem.classList.remove('swiping', 'swipe-ready');
            activeItem.style.transform = '';
            if (activePointerId !== null && activeItem.hasPointerCapture?.(activePointerId)) {
                try { activeItem.releasePointerCapture(activePointerId); } catch (_) {}
            }
            activeItem = null;
            activeWrap = null;
            activePointerId = null;
            currentDeltaX = 0;
            isHorizontalSwipe = null;
            hasVibrated = false;
        };

        container.addEventListener('pointerdown', (e) => {
            if (e.pointerType === 'mouse' && e.button !== 0) return;
            if (e.target.closest('[data-action="quick-answer"]')) return;

            const item = e.target.closest('.dash-item[data-id]');
            if (!item) return;

            activeItem = item;
            activeWrap = item.closest('.dash-item-wrap');
            activePointerId = e.pointerId;
            startX = e.clientX;
            startY = e.clientY;
            currentDeltaX = 0;
            isHorizontalSwipe = null;
            hasVibrated = false;
        });

        container.addEventListener('pointermove', (e) => {
            if (!activeItem || e.pointerId !== activePointerId) return;

            const deltaX = e.clientX - startX;
            const deltaY = e.clientY - startY;

            if (isHorizontalSwipe === null) {
                if (Math.hypot(deltaX, deltaY) < DEADZONE_PX) return;

                if (Math.abs(deltaX) > Math.abs(deltaY)) {
                    isHorizontalSwipe = true;
                    activeItem.classList.add('swiping');
                    try { activeItem.setPointerCapture(e.pointerId); } catch (_) {}
                } else {
                    isHorizontalSwipe = false;
                    resetSwipeVisuals();
                    return;
                }
            }

            if (!isHorizontalSwipe) return;

            currentDeltaX = deltaX;
            const clampedX = Math.max(-MAX_TRANSLATE_PX, Math.min(MAX_TRANSLATE_PX, deltaX));
            activeItem.style.transform = `translate3d(${clampedX}px, 0, 0)`;

            if (activeWrap) {
                const progress = Math.min(1, Math.abs(deltaX) / SWIPE_THRESHOLD_PX);
                activeWrap.style.setProperty('--swipe-progress', progress.toFixed(2));
            }

            if (Math.abs(deltaX) >= SWIPE_THRESHOLD_PX) {
                activeItem.classList.add('swipe-ready');
                if (!hasVibrated) {
                    if (navigator.vibrate) navigator.vibrate(15);
                    hasVibrated = true;
                }
            } else {
                activeItem.classList.remove('swipe-ready');
                hasVibrated = false;
            }
        });

        container.addEventListener('pointerup', (e) => {
            if (!activeItem || e.pointerId !== activePointerId) return;

            const item = activeItem;
            const finalDeltaX = currentDeltaX;
            const wasHorizontal = isHorizontalSwipe === true;

            resetSwipeVisuals();

            if (wasHorizontal && Math.abs(finalDeltaX) >= SWIPE_THRESHOLD_PX) {
                lastSwipeTimestamp = performance.now();
                const verseId = Number(item.getAttribute('data-id'));
                localStorage.setItem('neuroBibleSwipeDiscovered', 'true');

                requestAnimationFrame(() => {
                    startFlashcardFromDash(verseId, true);
                });
            }
        });

        container.addEventListener('pointercancel', () => {
            resetSwipeVisuals();
        });

        container.addEventListener('click', (e) => {
            const quickBtn = e.target.closest('[data-action="quick-answer"]');
            if (quickBtn) {
                e.preventDefault();
                e.stopPropagation();
                const item = quickBtn.closest('.dash-item[data-id]');
                if (!item) return;
                const verseId = Number(item.getAttribute('data-id'));
                localStorage.setItem('neuroBibleSwipeDiscovered', 'true');
                startFlashcardFromDash(verseId, true);
                return;
            }

            if (performance.now() - lastSwipeTimestamp < 450) {
                e.preventDefault();
                e.stopPropagation();
                return;
            }

            const item = e.target.closest('.dash-item[data-id]');
            if (!item) return;

            const verseId = Number(item.getAttribute('data-id'));
            startFlashcardFromDash(verseId, false);
        });
    });
}

function maybeShowSwipeHint(totalActiveCards) {
    if (swipeHintShownThisSession || totalActiveCards === 0) return;
    if (window.__nbNewDayToastActive) return;
    if (localStorage.getItem('neuroBibleSwipeDiscovered') === 'true') {
        swipeHintShownThisSession = true;
        return;
    }

    const views = Number(localStorage.getItem('neuroBibleSwipeHintCount') || '0');
    swipeHintShownThisSession = true;

    if (views < 2) {
        localStorage.setItem('neuroBibleSwipeHintCount', String(views + 1));
        setTimeout(() => {
            if (window.__nbNewDayToastActive) return;
            showToast('Dica: deslize um card para ir direto à resposta.', 'info');
        }, 2600);
    }
}

export function renderFavorableDayCard() {
    const panel = document.getElementById('favorableDayPanel');
    const unit = document.getElementById('plantingUnit');
    const titleEl = document.getElementById('favorableDayTitle');
    const msgEl = document.getElementById('favorableDayMsg');
    const iconEl = document.getElementById('favorableDayIcon');
    const actionsEl = document.getElementById('favorableDayActions');
    if (!panel || !titleEl || !msgEl || !iconEl) return;

    const state = evaluatePlantingState();
    const isPrimaryFocus = state.canPlantToday && (state.isDayComplete || (state.totalTodayCount === 0 && state.totalOverdueCount === 0));

    panel.style.display = 'block';
    panel.className = 'dashboard-panel planting-summary ' + (state.canPlantToday ? 'favorable-variant' : 'wait-variant');

    if (unit) {
        unit.classList.remove('is-ready', 'is-paused', 'is-primary-focus');
        unit.classList.add(state.canPlantToday ? 'is-ready' : 'is-paused');
        if (isPrimaryFocus) unit.classList.add('is-primary-focus');
    }

    if (state.canPlantToday) {
        titleEl.innerText = isPrimaryFocus ? 'Tudo em dia · Janela livre' : 'Janela livre hoje';
        msgEl.innerText = isPrimaryFocus
            ? 'Sua agenda tem folga para iniciar um novo versículo hoje.'
            : 'Nenhuma sobrecarga prevista nos próximos 60 dias.';
        iconEl.innerHTML = `<svg width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>`;

        if (actionsEl) {
            const btnClass = isPrimaryFocus ? 'btn-main planting-cta' : 'btn-secondary planting-cta';
            const btnLabel = isPrimaryFocus ? '+ Iniciar novo versículo' : '+ Novo versículo';
            actionsEl.innerHTML = `<button type="button" class="${btnClass}" onclick="window.toggleInputSection()">${btnLabel}</button>`;
        }
    } else {
        titleEl.innerText = 'Momento de consolidar';
        const reasonText = state.blockReason || 'Foque nas revisões atuais.';

        if (state.bestDateISO) {
            const [ano, mes, dia] = state.bestDateISO.split('-');
            const safeDateBR = `${dia}/${mes}`;
            const dayWord = state.diffDays === 1 ? '1 dia' : `${state.diffDays} dias`;
            msgEl.innerText = `${reasonText} Próxima janela ideal em ${dayWord} (${safeDateBR}/${ano}).`;
            if (actionsEl) {
                actionsEl.innerHTML = `<button type="button" class="btn-secondary planting-cta" onclick="window.applySafeDate('${state.bestDateISO}')">Agendar para ${safeDateBR} →</button>`;
            }
        } else {
            msgEl.innerText = `${reasonText} Equilibre a agenda para abrir uma nova janela.`;
            if (actionsEl) actionsEl.innerHTML = '';
        }

        iconEl.innerHTML = `<svg width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`;
    }
}

window.applySafeDate = function(isoDate) {
    if (!isoDate) return;
    const section = document.getElementById('inputSection');
    if (section) section.classList.remove('collapsed');

    const dateEl = document.getElementById('startDate');
    if (dateEl) {
        dateEl.value = isoDate;
        updatePreviewPanel();
    }
    const refEl = document.getElementById('ref');
    if (refEl) refEl.focus({ preventScroll: true });
    if (section) {
        const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        section.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'nearest' });
    }
};

export function handleRescueOperation() {
    if (!confirm('Redistribuir os versículos atrasados gradualmente nos próximos dias livres para evitar sobrecarga?')) return;

    const todayStr = getLocalDateISO(new Date());
    let processedCount = 0;

    const liveLoadMap = getCurrentLoadMap();

    let searchDateObj = new Date();
    searchDateObj.setDate(searchDateObj.getDate() + 1);

    const MAX_DAILY_LOAD = getDynamicLimit(appData);
    const SAFE_LOAD_LIMIT = Math.max(1, Math.floor(MAX_DAILY_LOAD * 0.7));

    appData.verses.forEach(v => {
        const pastDates = v.dates.filter(d => d < todayStr);
        const lastInt = v.lastInteraction || '0000-00-00';
        const isPending = pastDates.some(d => d > lastInt);
        const isDoneToday = v.lastInteraction === todayStr;

        if (isPending && !isDoneToday) {
            let slotFound = false;
            let guard = 0;

            while (!slotFound && guard < 365) {
                const isoDate = getLocalDateISO(searchDateObj);
                const currentLoad = liveLoadMap[isoDate] || 0;

                if (currentLoad < SAFE_LOAD_LIMIT) {
                    v.dates.forEach(oldD => {
                        if (liveLoadMap[oldD]) liveLoadMap[oldD]--;
                    });

                    v.startDate = isoDate;
                    v.dates = calculateSRSDates(isoDate);

                    v.lastInteraction = null;
                    v.interactionCount = 0;

                    v.dates.forEach(newD => {
                        liveLoadMap[newD] = (liveLoadMap[newD] || 0) + 1;
                    });

                    slotFound = true;
                    processedCount++;
                } else {
                    searchDateObj.setDate(searchDateObj.getDate() + 1);
                    guard++;
                }
            }
        }
    });

    if (processedCount > 0) {
        saveToStorage();
        if (window.saveVerseToFirestore) {
            appData.verses.forEach(v => window.saveVerseToFirestore(v, true, 'Rescue_Smart_Dist'));
        }

        updateTable();
        updateRadar();
        updatePacingUI();
        renderDashboard();
        const label = processedCount === 1 ? '1 versículo redistribuído' : `${processedCount} versículos redistribuídos`;
        if (window.showToast) window.showToast(`${label} suavemente.`, 'success');
    } else {
        if (window.showToast) window.showToast('Nenhum versículo elegível para redistribuição.', 'warning');
    }
}

export function processAndGenerate() {
    const ref = document.getElementById('ref').value.trim();
    const text = document.getElementById('text').value.trim();
    const startDate = document.getElementById('startDate').value;

    if (!ref || !startDate) {
        showToast('Preencha referência e data.', 'error');
        return;
    }

    const state = evaluatePlantingState();
    const tomorrowObj = new Date(state.todayStr + 'T00:00:00');
    tomorrowObj.setDate(tomorrowObj.getDate() + 1);
    const tomorrowStr = getLocalDateISO(tomorrowObj);

    // Valida cadência para a data escolhida — permite datas futuras vindas de applySafeDate()
    if (startDate === state.todayStr && !state.isCadenceSafe) {
        showToast(state.blockReason || 'Respeite o intervalo do seu ritmo atual.', 'warning');
        return;
    }
    if (state.interval === 3 && state.minCadenceOffset === 2 && startDate === tomorrowStr) {
        showToast('Dia de descanso no Ritmo Leve. Escolha a próxima janela sugerida.', 'warning');
        return;
    }

    const reviewDates = calculateSRSDates(startDate);
    const overloadLimit = getDynamicLimit(appData);
    const loadMap = getCurrentLoadMap();
    const congestedDates = reviewDates.filter(d => (loadMap[d] || 0) >= overloadLimit);

    if (congestedDates.length > 0) {
        setPendingVerseData({ ref, text, startDate, dates: reviewDates });
        const modal = document.getElementById('conflictModal');
        const msg = document.getElementById('conflictMsg');
        if (msg) {
            msg.innerHTML = `Datas no limite (${overloadLimit} revisões/dia): <b>${congestedDates.map(d => d.split('-').reverse().slice(0, 2).join('/')).join(', ')}</b>. Deseja otimizar?`;
        }
        if (modal) modal.style.display = 'flex';
        return;
    }

    finalizeSave(ref, text, startDate, reviewDates);
}

function finalizeSave(ref, text, startDate, reviewDates) {
    const newVerse = {
        id: Date.now(),
        ref: ref,
        text: text,
        startDate: startDate,
        dates: reviewDates,
        lastInteraction: null,
        interactionCount: 0
    };

    addVerseToState(newVerse);
    saveToStorage();

    if (window.saveVerseToFirestore) window.saveVerseToFirestore(newVerse);

    const optICS = document.getElementById('optExportICS');
    if (optICS && optICS.checked) {
        generateICSFile(newVerse, reviewDates);
        optICS.checked = false;
    }

    updateTable();
    updateRadar();
    updatePacingUI();
    renderDashboard();

    document.getElementById('ref').value = '';
    document.getElementById('text').value = '';
    updatePreviewPanel();

    showToast(`"${ref}" agendado com sucesso.`, 'success');
}

export function startEdit(id) {
    const verse = appData.verses.find(v => v.id === id);
    if (!verse) return;

    setEditingVerseId(id);
    const inputSection = document.getElementById('inputSection');
    if (inputSection) inputSection.classList.remove('collapsed');

    const titleEl = document.getElementById('inputSectionTitle');
    if (titleEl) titleEl.innerText = 'Editar versículo';

    const formFields = ['ref', 'startDate', 'text'];
    formFields.forEach(fieldId => {
        const el = document.getElementById(fieldId);
        if (el) {
            el.value = verse[fieldId] || '';
            el.classList.add('editing-highlight');
        }
    });

    const btnCreate = document.getElementById('btnCreate');
    const btnControls = document.getElementById('editControls');
    if (btnCreate) btnCreate.style.display = 'none';
    if (btnControls) btnControls.style.display = 'flex';

    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (inputSection) {
        inputSection.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'nearest' });
    }
    updatePreviewPanel();
}

export function saveEdit() {
    if (!editingVerseId.value) return;

    const verseIndex = appData.verses.findIndex(v => v.id === editingVerseId.value);
    if (verseIndex === -1) return;

    const ref = document.getElementById('ref').value.trim();
    const text = document.getElementById('text').value.trim();
    const startDate = document.getElementById('startDate').value;

    if (!ref || !startDate) return showToast('Dados incompletos.', 'error');

    let dates = appData.verses[verseIndex].dates;
    if (startDate !== appData.verses[verseIndex].startDate) {
        dates = calculateSRSDates(startDate);
    }

    const updatedVerse = {
        ...appData.verses[verseIndex],
        ref, text, startDate, dates
    };

    updateVerseInState(updatedVerse);
    saveToStorage();
    if (window.saveVerseToFirestore) window.saveVerseToFirestore(updatedVerse);

    cancelEdit();
    updateTable();
    updatePacingUI();
    renderDashboard();
    updateRadar();
    showToast('Versículo atualizado.', 'success');
}

export function cancelEdit() {
    setEditingVerseId(null);

    const titleEl = document.getElementById('inputSectionTitle');
    if (titleEl) titleEl.innerText = 'Novo versículo';

    const formFields = ['ref', 'startDate', 'text'];
    formFields.forEach(fieldId => {
        const el = document.getElementById(fieldId);
        if (el) {
            el.value = '';
            el.classList.remove('editing-highlight');
        }
    });

    const startDateInput = document.getElementById('startDate');
    if (startDateInput) startDateInput.value = getLocalDateISO(new Date());

    const btnCreate = document.getElementById('btnCreate');
    const btnControls = document.getElementById('editControls');
    if (btnCreate) btnCreate.style.display = 'flex';
    if (btnControls) btnControls.style.display = 'none';

    updatePreviewPanel();
}

let undoTimer = null;
let verseBackup = null;
let verseIndexBackup = -1;

export function deleteVerse(id) {
    // Se houver outra exclusão pendente nos últimos 5s, finaliza antes para não ressuscitar no reload
    if (undoTimer && verseBackup) {
        clearTimeout(undoTimer);
        undoTimer = null;
        finalizeDeletion(verseBackup.id);
    }
    if (editingVerseId.value === id) cancelEdit();

    const result = deleteVerseFromState(id);
    if (!result) return;

    verseBackup = result.item;
    verseIndexBackup = result.index;

    updateTable();
    updateRadar();
    updatePacingUI();
    renderDashboard();

    showUndoToast();

    undoTimer = setTimeout(() => {
        undoTimer = null;
        finalizeDeletion(id);
    }, 5000);
}

export function handleUndo() {
    if (!verseBackup) return;
    if (undoTimer) {
        clearTimeout(undoTimer);
        undoTimer = null;
    }

    restoreVerseToState(verseIndexBackup, verseBackup);

    updateTable();
    updateRadar();
    updatePacingUI();
    renderDashboard();
    verseBackup = null;

    const box = document.getElementById('toastBox');
    if (box) box.innerHTML = '';
    showToast('Ação desfeita.', 'success');
}

function finalizeDeletion(id) {
    saveToStorage();
    if (window.handleCloudDeletion) window.handleCloudDeletion(id);
    verseBackup = null;
}

function showUndoToast() {
    const box = document.getElementById('toastBox');
    if (!box) return;
    const el = document.createElement('div');
    el.className = 'toast warning';
    const trashIcon = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>`;

    el.innerHTML = `${trashIcon}<span>Item excluído.</span><button type="button" onclick="handleUndo()" class="toast-undo-btn">Desfazer</button>`;
    box.innerHTML = '';
    box.appendChild(el);
    setTimeout(() => {
        el.classList.add('is-leaving');
        setTimeout(() => {
            if (el.parentNode) el.remove();
        }, 260);
    }, 4740);
}

export function updateTable() {
    const tbody = document.getElementById('historyTableBody');
    if (!tbody) return;

    const countEl = document.getElementById('countDisplay');
    if (countEl) countEl.innerText = appData.verses.length;

    tbody.innerHTML = '';

    [...appData.verses].reverse().forEach(v => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td><strong class="scripture-ref">${v.ref}</strong></td>
            <td class="tabular-cell">${v.startDate.split('-').reverse().join('/')}</td>
            <td class="actions-cell">
                <button type="button" class="edit-btn" onclick="startEdit(${v.id})" title="Editar ${v.ref}" aria-label="Editar ${v.ref}">
                    <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                </button>
                <button type="button" class="delete-btn" onclick="deleteVerse(${v.id})" title="Excluir ${v.ref}" aria-label="Excluir ${v.ref}">
                    <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                </button>
            </td>
        `;
        tbody.appendChild(tr);
    });

    const searchInput = document.getElementById('searchHistory');
    if (searchInput && searchInput.value.trim() !== '') {
        filterHistory({ target: searchInput });
    } else {
        const noRes = document.getElementById('noResultsMsg');
        if (noRes) noRes.style.display = 'none';
    }
}

export function updatePreviewPanel() {
    const dateEl = document.getElementById('startDate');
    const refEl = document.getElementById('ref');

    if (!dateEl || !refEl) return;

    const dateInput = dateEl.value;
    const refInput = refEl.value.trim();
    const panel = document.getElementById('previewPanel');
    const container = document.getElementById('previewChips');

    if (!dateInput || (refInput.length < 3 && !editingVerseId.value)) {
        if (panel) panel.style.display = 'none';
        updateRadar();
        return;
    }

    const futureDates = calculateSRSDates(dateInput);
    const currentLoadMap = getCurrentLoadMap();
    const limit = getDynamicLimit(appData);

    if (panel) panel.style.display = 'block';
    if (container) {
        container.innerHTML = futureDates.map((dateStr, index) => {
            const d = new Date(dateStr + 'T00:00:00');
            const dayName = d.toLocaleDateString('pt-BR', { weekday: 'short' });
            const formattedDate = d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
            const load = currentLoadMap[dateStr] || 0;
            const isOverloaded = load >= limit;
            return `<span class="date-chip ${isOverloaded ? 'is-overloaded' : ''}">Rev ${index + 1}: ${dayName} ${formattedDate}</span>`;
        }).join('');
    }
    updateRadar();
}

export function getCurrentLoadMap() {
    const map = {};
    appData.verses.forEach(v => {
        v.dates.forEach(d => {
            map[d] = (map[d] || 0) + 1;
        });
    });
    return map;
}

export function checkStreak() {
    const today = getLocalDateISO(new Date());
    if (!appData.stats) appData.stats = { streak: 0, lastLogin: null, currentXP: 0 };
    const lastInteraction = appData.stats.lastLogin;

    if (!lastInteraction) {
        updateLevelUI();
        renderStreakUI();
        return;
    }

    const yesterdayDate = new Date();
    yesterdayDate.setDate(yesterdayDate.getDate() - 1);
    const yesterdayStr = getLocalDateISO(yesterdayDate);

    if (lastInteraction === today || lastInteraction === yesterdayStr) {
        updateLevelUI();
        renderStreakUI();
        return;
    }

    if (lastInteraction < yesterdayStr) {
        appData.stats.streak = 0;
        appData.stats.currentXP = 0;
        saveToStorage();
        if (window.saveStatsToFirestore) window.saveStatsToFirestore(appData.stats);
        updateLevelUI();
        renderStreakUI();
    }
}

export function renderStreakUI() {
    const badge = document.getElementById('streakBadge');
    if (badge && appData.stats) {
        const streak = appData.stats.streak || 0;
        const label = streak === 1 ? '1 dia seguido' : (streak === 0 ? '0 dias' : `${streak} dias seguidos`);
        const flameIcon = `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0 1.1.2 2.2.5 3z"/></svg>`;
        badge.innerHTML = `${flameIcon} <span>${label}</span>`;
    }
}

export function updateLevelUI() {
    const iconEl = document.getElementById('lvlIcon');
    const summaryEl = document.getElementById('lvlSummary');
    if (!appData.stats) appData.stats = { currentXP: 0 };
    const currentXP = appData.stats.currentXP || 0;
    const info = getLevelInfo(currentXP);

    const levelIcons = {
        0: '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21V11"/><path d="M12 11c0-4 3-7 7-7 0 4-3 7-7 7z"/><path d="M12 13c0-3-2.5-5.5-5.5-5.5 0 3 2.5 5.5 5.5 5.5z"/></svg>',
        250: '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v9"/><path d="M12 12c-3 2-5 5-5 9"/><path d="M12 12c3 2 5 5 5 9"/><path d="M12 12v9"/><path d="M7 7h10"/></svg>',
        500: '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22v-8"/><path d="M7 14h10l-5-10-5 10z"/><path d="M9 19h6"/></svg>',
        1000: '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="14" r="6"/><path d="M12 8V4"/><path d="M12 6c2-2 4-2 5-1"/></svg>',
        1500: '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>'
    };

    if (iconEl) {
        iconEl.innerHTML = levelIcons[info.min] || levelIcons[0];
        const pill = document.getElementById('levelBadge');
        if (pill) pill.title = `${info.title}: ${currentXP} XP`;
    }
    if (summaryEl) {
        summaryEl.innerText = `${info.title} · ${currentXP} XP`;
    }

    const xpCurrentEl = document.getElementById('xpCurrentDisplay');
    const xpNextEl = document.getElementById('xpNextDisplay');
    const barFill = document.getElementById('xpBarFill');

    if (barFill) {
        let percentage = 0;
        const range = info.next - info.min;
        if (info.next === Infinity) percentage = 100;
        else percentage = Math.floor(((currentXP - info.min) / range) * 100);

        barFill.style.width = `${percentage}%`;
        if (xpCurrentEl) xpCurrentEl.innerText = `${currentXP} XP`;
        if (xpNextEl) xpNextEl.innerText = info.next === Infinity ? 'Nível máximo' : `Próx: ${info.next} XP`;
    }
}

export function openGamificationModal() {
    updateLevelUI();
    document.getElementById('gamificationModal').style.display = 'flex';
}

export function closeGamificationModal() {
    document.getElementById('gamificationModal').style.display = 'none';
}

export function updatePacingUI() {
    const btn = document.getElementById('btnPacing');
    if (!btn) return;
    const interval = appData.settings?.planInterval || 1;
    const indicatorEl = document.getElementById('activePlanIcon');
    const labelEl = document.getElementById('activePlanLabel');

    const icons = {
        1: '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>',
        2: '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="m16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="m2 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="M7 21h10"/><path d="M12 3v18"/><path d="M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2"/></svg>',
        3: '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M20.24 12.24a6 6 0 0 0-8.49-8.49L5 10.5V19h8.5z"/><line x1="16" y1="8" x2="2" y2="22"/><line x1="17.5" y1="15" x2="9" y2="15"/></svg>'
    };
    const labels = {
        1: 'Intenso',
        2: 'Moderado',
        3: 'Leve'
    };

    const planName = labels[interval] || labels[1];
    if (indicatorEl) indicatorEl.innerHTML = icons[interval] || icons[1];
    if (labelEl) labelEl.innerText = planName;

    document.querySelectorAll('.plan-card-option').forEach(el => el.classList.remove('is-selected'));
    const activeCard = document.getElementById(`planOption${interval}`);
    if (activeCard) activeCard.classList.add('is-selected');

    const state = evaluatePlantingState();
    if (state.canPlantToday) {
        setPacingState(btn, 'ready');
        btn.dataset.blockReason = '';
        btn.title = `Ritmo ${planName} · janela livre hoje`;
        btn.setAttribute('aria-label', `Ritmo ${planName}, janela livre hoje. Alterar ritmo.`);
    } else {
        setPacingState(btn, 'blocked');
        btn.dataset.blockReason = state.blockReason;
        btn.title = `Ritmo ${planName} · ${state.blockReason}`;
        btn.setAttribute('aria-label', `Ritmo ${planName}, ${state.blockReason} Alterar ritmo.`);
    }
}

function setPacingState(btn, state) {
    btn.classList.remove('is-ready', 'is-blocked');
    btn.classList.add(`is-${state}`);
}

export function openPlanModal() {
    updatePacingUI();
    document.getElementById('planModal').style.display = 'flex';
}
export function closePlanModal() {
    document.getElementById('planModal').style.display = 'none';
}
export function selectPlan(days) {
    appData.settings.planInterval = days;
    saveToStorage();
    if (window.saveSettingsToFirestore) window.saveSettingsToFirestore(appData.settings);
    updatePacingUI();
    renderFavorableDayCard();
    updateRadar();
    updatePreviewPanel();
    closePlanModal();
}

export function openRadarModal() {
    updateRadar();
    document.getElementById('radarModal').style.display = 'flex';
}

export function closeRadarModal() {
    const modal = document.getElementById('radarModal');
    if (modal) modal.style.display = 'none';
}

export function openChangelog() {
    const modal = document.getElementById('changelogModal');
    const body = document.getElementById('changelogBody');

    if (body && window.neuroChangelog) {
        body.innerHTML = window.neuroChangelog.map(log => `
            <div class="changelog-item">
                <h4>v${log.version} <small class="changelog-date">${log.date.split('-').reverse().join('/')}</small></h4>
                <p class="changelog-title">${log.title}</p>
                <ul class="changelog-ul">
                    ${log.changes.map(change => `<li>${change}</li>`).join('')}
                </ul>
            </div>
        `).join('');
    }

    if (modal) modal.style.display = 'flex';
}

export function closeChangelog() {
    const modal = document.getElementById('changelogModal');
    if (modal) modal.style.display = 'none';
}

export function toggleHistory() {
    const section = document.getElementById('historySection');
    if (section) section.classList.toggle('collapsed');
}

export function filterHistory(event) {
    const inputEl = event?.target || document.getElementById('searchHistory');
    if (!inputEl) return;
    const term = inputEl.value.trim().toLowerCase();
    const rows = document.querySelectorAll('#historyTableBody tr');
    let visibleCount = 0;

    rows.forEach(row => {
        const text = row.innerText.toLowerCase();
        const match = text.includes(term);
        row.style.display = match ? '' : 'none';
        if (match) visibleCount++;
    });

    const noRes = document.getElementById('noResultsMsg');
    if (noRes) {
        noRes.style.display = (term !== '' && visibleCount === 0) ? 'block' : 'none';
    }
}

export function closeConflictModal() {
    const modal = document.getElementById('conflictModal');
    if (modal) modal.style.display = 'none';
    setPendingVerseData(null);
}

export function forceSavePendingVerse() {
    if (!pendingVerseData.value) {
        closeConflictModal();
        return;
    }
    const data = pendingVerseData.value;
    closeConflictModal();
    finalizeSave(data.ref, data.text, data.startDate, data.dates);
}

export function confirmSmartReschedule() {
    if (!pendingVerseData.value) return;

    const data = pendingVerseData.value;
    const limit = getDynamicLimit(appData);
    const loadMap = getCurrentLoadMap();
    const optimizedDates = [];

    data.dates.forEach(d => {
        let searchDate = d;
        let guard = 0;
        while (((loadMap[searchDate] || 0) >= limit || optimizedDates.includes(searchDate)) && guard < 365) {
            const dateObj = new Date(searchDate + 'T00:00:00');
            dateObj.setDate(dateObj.getDate() + 1);
            searchDate = getLocalDateISO(dateObj);
            guard++;
        }
        optimizedDates.push(searchDate);
        loadMap[searchDate] = (loadMap[searchDate] || 0) + 1;
    });

    optimizedDates.sort();
    closeConflictModal();
    finalizeSave(data.ref, data.text, data.startDate, optimizedDates);
}

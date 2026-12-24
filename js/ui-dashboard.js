// js/ui-dashboard.js
import { 
    appData, addVerseToState, updateVerseInState, deleteVerseFromState, restoreVerseToState,
    editingVerseId, setEditingVerseId, pendingVerseData, setPendingVerseData 
} from './core.js';
import { saveToStorage } from './storage.js';
import { calculateSRSDates, generateICSFile, findNextLightDay, getDynamicLimit } from './srs-engine.js';
import { getLocalDateISO, showToast, getLevelInfo } from './utils.js';
import { startFlashcardFromDash } from './flashcard.js';

// --- LOGICA DO ACCORDION (INPUT SECTION) ---
export function toggleInputSection() {
    const section = document.getElementById('inputSection');
    if(section) section.classList.toggle('collapsed');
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
    const isPreviewActive = refEl && refEl.value.trim() !== "";
    
    if (isPreviewActive) {
        currentPreviewDates.forEach(d => {
            loadMap[d] = (loadMap[d] || 0) + 1;
        });
    }

    const todayStr = getLocalDateISO(new Date());
    const todayLoad = loadMap[todayStr] || 0;
    
    const radarBtn = document.getElementById('btnRadar');
    if (radarBtn) {
        if (todayLoad > 0) {
            radarBtn.classList.add('has-alert');
            radarBtn.title = `Atenção: ${todayLoad} revisões para hoje!`;
        } else {
            radarBtn.classList.remove('has-alert');
        }
    }

    const today = new Date();
    for (let i = 0; i < 63; i++) {
        const d = new Date(today);
        d.setDate(d.getDate() + i);
        const dateStr = getLocalDateISO(d);
        const count = loadMap[dateStr] || 0;

        const cell = document.createElement('div');
        cell.className = 'day-cell';
        
        if (count > 0) {
            cell.style.cursor = 'pointer';
            cell.onclick = () => {
                if(window.closeRadarModal) window.closeRadarModal();
                if(window.openDailyReview) window.openDailyReview(dateStr);
            };
            cell.title = `${count} versículos`;
        }
        
        const maxLimit = getDynamicLimit(appData);
        const safeLimit = Math.max(1, Math.floor(maxLimit * 0.5));

        if (count === 0) cell.classList.add('load-0');
        else if (count <= safeLimit) cell.classList.add('load-low');
        else if (count < maxLimit) cell.classList.add('load-med');
        else cell.classList.add('load-high');

        if (isPreviewActive && currentPreviewDates.includes(dateStr)) {
            cell.classList.add('is-preview');
        }

        const dayLabel = d.getDate().toString().padStart(2, '0');
        cell.innerHTML = `<span>${dayLabel}</span><strong>${count > 0 ? count : ''}</strong>`;
        grid.appendChild(cell);
    }
}

// --- DASHBOARD RENDER ---
export function renderDashboard() {
    const todayDash = document.getElementById('todayDashboard');
    const todayList = document.getElementById('todayList');
    const todayCount = document.getElementById('todayCount');
    const overduePanel = document.getElementById('overduePanel');
    const overdueList = document.getElementById('overdueList');
    const overdueCount = document.getElementById('overdueCount');
    
    const delayBadge = document.getElementById('delayBadge');
    const delayCount = document.getElementById('delayCount');

    if(!todayDash || !todayList) return;

    const todayStr = getLocalDateISO(new Date());
    const todayDateObj = new Date(todayStr + 'T00:00:00');
    
    let maxDelayDays = 0;
    let criticalOverdueCount = 0;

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
            
            if (diffDays > maxDelayDays) maxDelayDays = diffDays;

            if (diffDays > 3 && !isRecoveredLegacy) {
                criticalOverdueCount++;
            }

            v._displayMissedDate = referenceDateStr.split('-').reverse().join('/');
            v._displayDelayDays = diffDays;
            v._isRecoveredToday = (unmetDeadlines.length === 0 && isRecoveredLegacy); 
            return true;
        }
        return false;
    }).sort((a, b) => b._displayDelayDays - a._displayDelayDays);

    if (delayBadge && delayCount) {
        if (maxDelayDays > 0) {
            delayBadge.style.display = 'flex';
            delayCount.innerText = `${maxDelayDays}d`;
        } else {
            delayBadge.style.display = 'none';
        }
    }

    const todayVerses = appData.verses.filter(v => v.dates.includes(todayStr));

    if (overdueVerses.length > 0 && overduePanel) {
        overduePanel.style.display = 'block';
        
        let headerActionsHTML = `<div class="dash-count" id="overdueCount" style="background: #c0392b;">${overdueVerses.length}</div>`;
        
        if (overdueVerses.length > 3 && criticalOverdueCount > 3) {
            headerActionsHTML = `
                <div class="rescue-header-actions">
                    <button class="btn-rescue" onclick="window.handleRescueOperation()" title="Redistribuir atrasos críticos nos próximos dias livres">
                        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 2v6h6M21.5 22v-6h-6"/><path d="M22 11.5A10 10 0 0 0 3.2 7.2M2 12.5a10 10 0 0 0 18.8 4.2"/></svg>
                        Reiniciar Ciclo
                    </button>
                    <div class="dash-count" id="overdueCount" style="background: #c0392b;">${overdueVerses.length}</div>
                </div>
            `;
        }

        const headerEl = overduePanel.querySelector('.dash-header');
        if (headerEl) {
             headerEl.innerHTML = `
                <div style="color: #c0392b;">
                    <h2 style="color: #c0392b;">Atrasados</h2>
                    <small style="color: #e74c3c; font-weight: bold;">Recupere estes versículos primeiro!</small>
                </div>
                ${headerActionsHTML}
             `;
        }

        if(overdueCount) overdueCount.innerText = overdueVerses.length; 
        
        const overdueIcon = `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin-right:4px;"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`;
        const checkIcon = `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;
        const calendarIcon = `<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>`;

        if(overdueList) {
            overdueList.innerHTML = overdueVerses.map(v => {
                const count = v.lastInteraction === todayStr ? (v.interactionCount || 0) : 0;
                const hasBadge = count > 0;
                
                const itemClass = `dash-item ${v._isRecoveredToday ? 'overdue-completed' : ''} ${hasBadge ? 'has-badge' : ''}`;
                const borderColor = v._isRecoveredToday ? '#27ae60' : '#c0392b';
                const statusTextColor = v._isRecoveredToday ? '#27ae60' : '#c0392b';

                let badgeHTML = '';
                if (hasBadge) {
                    let badgeClass = 'interaction-badge pulse-anim';
                    if (count >= 10) badgeClass += ' purple'; 
                    else if (count >= 5) badgeClass += ' gold';   
                    badgeHTML = `<div class="${badgeClass}" title="${count} interações de recuperação hoje">${count}</div>`;
                }

                return `
                    <div class="${itemClass}" data-id="${v.id}" style="border-left: 4px solid ${borderColor}; flex-direction: column; align-items: flex-start; position: relative;">
                        <div style="width:100%; display:flex; justify-content:space-between; align-items:center;">
                            <strong>${v.ref}</strong>
                            <small style="color:${statusTextColor}; font-weight:bold;">${v._isRecoveredToday ? 'Recuperado' : '-' + v._displayDelayDays + ' dias'}</small>
                        </div>
                        
                        <div style="display:flex; align-items:center; width:100%; margin-top:8px;">
                            <span class="overdue-date-chip" title="Data original">
                                ${calendarIcon} ${v._displayMissedDate}
                            </span>
                            <div style="margin-left:auto; display:flex; align-items:center; color:${borderColor}; font-size:0.8rem; font-weight:bold;">
                                ${v._isRecoveredToday ? checkIcon + ' Reforço' : overdueIcon + ' Recuperar'}
                            </div>
                        </div>
                        ${badgeHTML}
                    </div>
                `;
            }).join('');
        }
    } else if (overduePanel) {
        overduePanel.style.display = 'none';
    }

    todayDash.style.display = 'block';
    todayCount.innerText = todayVerses.length;
    
    if(todayVerses.length === 0) {
        todayList.innerHTML = `<div class="dash-empty-state">Tudo em dia! Nenhuma nova missão para hoje.</div>`;
    } else {
        todayList.innerHTML = todayVerses.map(v => {
            const isDone = v.lastInteraction === todayStr;
            const count = isDone ? (v.interactionCount || 0) : 0; 
            const hasBadge = count > 0;
            
            let itemClass = `dash-item ${isDone ? 'completed' : ''} ${hasBadge ? 'has-badge' : ''}`;
            const borderColor = isDone ? '#2ecc71' : 'var(--accent)';

            let statusIcon = isDone ? 
                `<small style="color:#27ae60; font-weight:bold;">✓ Feito</small>` : 
                `<small style="color:var(--accent)">▶ Treinar</small>`;

            let badgeHTML = '';
            if (hasBadge) {
                let badgeClass = 'interaction-badge pulse-anim';
                if (count >= 10) badgeClass += ' purple'; 
                else if (count >= 5) badgeClass += ' gold';   
                badgeHTML = `<div class="${badgeClass}" title="${count} interações hoje">${count}</div>`;
            }

            return `
            <div class="${itemClass}" data-id="${v.id}" style="border-left: 4px solid ${borderColor}; position: relative;">
                <strong>${v.ref}</strong>
                ${statusIcon}
                ${badgeHTML}
            </div>
            `;
        }).join('');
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
        let activePointerId = null;
        let startX = 0;
        let startY = 0;
        let currentDeltaX = 0;
        let isHorizontalSwipe = null;
        let hasVibrated = false;

        const resetSwipeVisuals = () => {
            if (!activeItem) return;
            activeItem.classList.remove('swiping', 'swipe-ready');
            activeItem.style.transform = '';
            if (activePointerId !== null && activeItem.hasPointerCapture?.(activePointerId)) {
                try { activeItem.releasePointerCapture(activePointerId); } catch (_) {}
            }
            activeItem = null;
            activePointerId = null;
            currentDeltaX = 0;
            isHorizontalSwipe = null;
            hasVibrated = false;
        };

        container.addEventListener('pointerdown', (e) => {
            if (e.pointerType === 'mouse' && e.button !== 0) return;
            const item = e.target.closest('.dash-item[data-id]');
            if (!item) return;

            activeItem = item;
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
    if (localStorage.getItem('neuroBibleSwipeDiscovered') === 'true') {
        swipeHintShownThisSession = true;
        return;
    }

    const views = Number(localStorage.getItem('neuroBibleSwipeHintCount') || '0');
    swipeHintShownThisSession = true;

    if (views < 2) {
        localStorage.setItem('neuroBibleSwipeHintCount', String(views + 1));
        setTimeout(() => {
            showToast("💡 Dica: Já sabe de cor? Arraste o card para o lado para ir direto à resposta!", "success");
        }, 2200);
    }
}

export function renderFavorableDayCard() {
    const panel = document.getElementById('favorableDayPanel');
    if (!panel) return;

    const limit = getDynamicLimit(appData);
    const loadMap = getCurrentLoadMap();
    
    let currentDate = new Date();
    let diffDays = 0;
    let isFavorable = false;
    let bestDateISO = null;

    for (let i = 0; i < 30; i++) {
        const testDateISO = getLocalDateISO(currentDate);
        const projectedDates = calculateSRSDates(testDateISO);

        const hasConflict = projectedDates.some(d => (loadMap[d] || 0) >= limit);

        if (!hasConflict) {
            isFavorable = (i === 0);
            bestDateISO = testDateISO;
            break;
        }
        currentDate.setDate(currentDate.getDate() + 1);
        diffDays++;
    }

    const titleEl = document.getElementById('favorableDayTitle');
    const msgEl = document.getElementById('favorableDayMsg');
    const iconEl = document.getElementById('favorableDayIcon');

    panel.style.display = 'block';
    panel.className = 'dashboard-panel ' + (isFavorable ? 'favorable-variant' : 'wait-variant');

    if (isFavorable) {
        titleEl.innerText = "Sinal Verde!";
        msgEl.innerText = "Hoje é um dia excelente para iniciar um novo versículo.";
        iconEl.innerHTML = `<svg width="24" height="24" stroke="#27ae60" fill="none" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>`;
    } else {
        titleEl.innerText = "Momento de Consolidar";
        
        let safeDateStr = bestDateISO;
        if (bestDateISO) {
            const [ano, mes, dia] = bestDateISO.split('-');
            safeDateStr = `${dia}/${mes}/${ano}`;
        }

        msgEl.innerHTML = `Faltam ${diffDays} dia(s) para um novo ciclo ideal. Foque nas revisões! 
            <br><a href="#" onclick="event.preventDefault(); window.applySafeDate('${bestDateISO}')" style="color: #d35400; text-decoration: underline; font-weight: bold; margin-top: 5px; display: inline-block;">Agendar automaticamente para ${safeDateStr}</a>`;
        
        iconEl.innerHTML = `<svg width="24" height="24" stroke="#d35400" fill="none" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>`;
    }
}

window.applySafeDate = function(isoDate) {
    const section = document.getElementById('inputSection');
    if (section) section.classList.remove('collapsed');
    
    const dateEl = document.getElementById('startDate');
    if (dateEl) {
        dateEl.value = isoDate;
        updatePreviewPanel(); 
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
};

export function handleRescueOperation() {
    if (!confirm("O Resgate Tático irá redistribuir seus atrasos GRADUALMENTE nos próximos dias livres para evitar sobrecarga. Deseja continuar?")) return;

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
            
            while (!slotFound) {
                const isoDate = getLocalDateISO(searchDateObj);
                const currentLoad = liveLoadMap[isoDate] || 0;

                if (currentLoad < SAFE_LOAD_LIMIT) {
                    v.dates.forEach(oldD => {
                        if(liveLoadMap[oldD]) liveLoadMap[oldD]--;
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
                }
            }
        }
    });

    if (processedCount > 0) {
        saveToStorage();
        if (window.saveVerseToFirestore) {
            appData.verses.forEach(v => window.saveVerseToFirestore(v, true, 'Rescue_Smart_Dist'));
        }
        
        window.updateRadar();
        renderDashboard();
        window.showToast(`Alívio Tático: ${processedCount} versículos distribuídos suavemente!`, "success");
    } else {
        window.showToast("Nenhum versículo elegível para resgate.", "warning");
    }
}

export function processAndGenerate() {
    const btn = document.getElementById('btnPacing');
    if (btn && btn.classList.contains('is-blocked')) {
        btn.style.transform = "scale(1.1)";
        setTimeout(() => btn.style.transform = "scale(1)", 200);
        
        // Pega a mensagem gerada pela Concordância Dupla
        const reason = btn.dataset.blockReason || "Respeite o intervalo do ciclo.";
        showToast(reason, 'warning');
        return; 
    }

    const ref = document.getElementById('ref').value.trim();
    const text = document.getElementById('text').value.trim();
    const startDate = document.getElementById('startDate').value;

    if (!ref || !startDate) {
        showToast("Preencha Referência e Data.", "error");
        return;
    }

    const reviewDates = calculateSRSDates(startDate);
    const overloadLimit = 5;
    const loadMap = getCurrentLoadMap();
    const congestedDates = reviewDates.filter(d => (loadMap[d] || 0) >= overloadLimit);

    if (congestedDates.length > 0) {
        setPendingVerseData({ ref, text, startDate, dates: reviewDates });
        const modal = document.getElementById('conflictModal');
        const msg = document.getElementById('conflictMsg');
        msg.innerHTML = `Datas congestionadas: <b>${congestedDates.map(d=>d.split('-').reverse().slice(0,2).join('/')).join(', ')}</b>. Deseja otimizar?`;
        modal.style.display = 'flex';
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

    updateTable();
    updateRadar();
    updatePacingUI();
    renderDashboard();
    generateICSFile(newVerse, reviewDates);

    document.getElementById('ref').value = '';
    document.getElementById('text').value = '';
    updatePreviewPanel();
    
    showToast(`"${ref}" agendado com sucesso!`, 'success');
}

export function startEdit(id) {
    const verse = appData.verses.find(v => v.id === id);
    if(!verse) return;

    setEditingVerseId(id);
    const inputSection = document.getElementById('inputSection');
    if(inputSection) inputSection.classList.remove('collapsed');

    const formFields = ['ref', 'startDate', 'text'];
    formFields.forEach(fieldId => {
        const el = document.getElementById(fieldId);
        if(el) {
            el.value = verse[fieldId] || '';
            el.classList.add('editing-highlight');
        }
    });

    const btnCreate = document.getElementById('btnCreate');
    const btnControls = document.getElementById('editControls');
    if(btnCreate) btnCreate.style.display = 'none';
    if(btnControls) btnControls.style.display = 'flex';

    window.scrollTo({ top: 0, behavior: 'smooth' });
    updatePreviewPanel();
}

export function saveEdit() {
    if(!editingVerseId.value) return;
    
    const verseIndex = appData.verses.findIndex(v => v.id === editingVerseId.value);
    if(verseIndex === -1) return;

    const ref = document.getElementById('ref').value.trim();
    const text = document.getElementById('text').value.trim();
    const startDate = document.getElementById('startDate').value;

    if (!ref || !startDate) return showToast("Dados incompletos.", "error");

    let dates = appData.verses[verseIndex].dates;
    if(startDate !== appData.verses[verseIndex].startDate) {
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
    renderDashboard();
    updateRadar();
    showToast('Versículo atualizado!', 'success');
}

export function cancelEdit() {
    setEditingVerseId(null);
    const formFields = ['ref', 'startDate', 'text'];
    formFields.forEach(fieldId => {
        const el = document.getElementById(fieldId);
        if(el) {
            el.value = '';
            el.classList.remove('editing-highlight');
        }
    });
    
    const startDateInput = document.getElementById('startDate');
    if(startDateInput) startDateInput.value = getLocalDateISO(new Date());

    const btnCreate = document.getElementById('btnCreate');
    const btnControls = document.getElementById('editControls');
    if(btnCreate) btnCreate.style.display = 'flex';
    if(btnControls) btnControls.style.display = 'none';
    
    updatePreviewPanel();
}

let undoTimer = null;
let verseBackup = null;
let verseIndexBackup = -1;

export function deleteVerse(id) {
    if (undoTimer) clearTimeout(undoTimer);
    if (editingVerseId.value === id) cancelEdit();

    const result = deleteVerseFromState(id);
    if(!result) return;
    
    verseBackup = result.item;
    verseIndexBackup = result.index;

    updateTable();
    updateRadar();
    updatePacingUI();
    renderDashboard();
    
    showUndoToast(id);

    undoTimer = setTimeout(() => {
        finalizeDeletion(id);
    }, 5000);
}

export function handleUndo() {
    if (!verseBackup) return;
    clearTimeout(undoTimer);
    undoTimer = null;

    restoreVerseToState(verseIndexBackup, verseBackup);
    
    updateTable();
    updateRadar();
    updatePacingUI();
    renderDashboard();
    verseBackup = null;
    
    const box = document.getElementById('toastBox');
    if(box) box.innerHTML = ''; 
    showToast('Ação desfeita!', 'success');
}

function finalizeDeletion(id) {
    saveToStorage(); 
    if (window.handleCloudDeletion) window.handleCloudDeletion(id);
    verseBackup = null;
}

function showUndoToast(id) {
    const box = document.getElementById('toastBox');
    if(!box) return;
    const el = document.createElement('div');
    el.className = `toast warning`;
    const trashIcon = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin-right:8px"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>`;
    
    el.innerHTML = `${trashIcon} Item excluído. <button onclick="handleUndo()" class="toast-undo-btn">Desfazer</button>`;
    box.innerHTML = '';
    box.appendChild(el);
    setTimeout(() => { if(el.parentNode) el.remove(); }, 5000);
}

export function updateTable() {
    const tbody = document.getElementById('historyTableBody');
    if(!tbody) return;
    
    const countEl = document.getElementById('countDisplay');
    if(countEl) countEl.innerText = appData.verses.length;
    
    tbody.innerHTML = '';

    [...appData.verses].reverse().forEach(v => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td><strong>${v.ref}</strong></td>
            <td>${v.startDate.split('-').reverse().join('/')}</td>
            <td>
                <button class="edit-btn" onclick="startEdit(${v.id})">✎</button>
                <button class="delete-btn" onclick="deleteVerse(${v.id})">x</button>
            </td>
        `;
        tbody.appendChild(tr);
    });
}

export function updatePreviewPanel() {
    const dateEl = document.getElementById('startDate');
    const refEl = document.getElementById('ref');
    
    if(!dateEl || !refEl) return;

    const dateInput = dateEl.value;
    const refInput = refEl.value.trim();
    const panel = document.getElementById('previewPanel');
    const container = document.getElementById('previewChips');

    if (!dateInput || (refInput.length < 3 && !editingVerseId.value)) {
        if(panel) panel.style.display = 'none';
        updateRadar();
        return;
    }

    const futureDates = calculateSRSDates(dateInput);
    const currentLoadMap = getCurrentLoadMap();
    
    if(panel) panel.style.display = 'block';
    if(container) {
        container.innerHTML = futureDates.map((dateStr, index) => {
            const d = new Date(dateStr + 'T00:00:00');
            const dayName = d.toLocaleDateString('pt-BR', { weekday: 'short' });
            const formattedDate = d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
            const load = currentLoadMap[dateStr] || 0;
            const isOverloaded = load >= 5; 
            return `<span class="date-chip ${isOverloaded ? 'is-overloaded' : ''}">Rev ${index+1}: ${dayName} ${formattedDate}</span>`;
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
        if(window.saveStatsToFirestore) window.saveStatsToFirestore(appData.stats);
        updateLevelUI();
        renderStreakUI();
    }
}

function renderStreakUI() {
    const badge = document.getElementById('streakBadge');
    if (badge && appData.stats) {
        const streak = appData.stats.streak || 0;
        const label = streak === 1 ? '1 dia seguido' : (streak === 0 ? '0 dias' : `${streak} dias seguidos`);
        const flameIcon = `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0 1.1.2 2.2.5 3z"/></svg>`;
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
        if(pill) pill.title = `${info.title}: ${currentXP} XP`;
    }
    if (summaryEl) {
        summaryEl.innerText = `${info.title} · ${currentXP} XP`;
    }

    const xpCurrentEl = document.getElementById('xpCurrentDisplay');
    const xpNextEl = document.getElementById('xpNextDisplay');
    const barFill = document.getElementById('xpBarFill');

    if (barFill) {
        let percentage = 0;
        let range = info.next - info.min;
        if (info.next === Infinity) percentage = 100;
        else percentage = Math.floor(((currentXP - info.min) / range) * 100);
        
        barFill.style.width = `${percentage}%`;
        if(xpCurrentEl) xpCurrentEl.innerText = `${currentXP} XP`;
        if(xpNextEl) xpNextEl.innerText = info.next === Infinity ? "Nível Máximo" : `Próx: ${info.next} XP`;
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
    if(!btn) return;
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

    if(indicatorEl) indicatorEl.innerHTML = icons[interval] || icons[1];
    if(labelEl) labelEl.innerText = labels[interval] || labels[1];

    document.querySelectorAll('.plan-card-option').forEach(el => el.classList.remove('is-selected'));
    const activeCard = document.getElementById(`planOption${interval}`);
    if (activeCard) activeCard.classList.add('is-selected');

    // --- GUARDA 1: O RADAR DE CAPACIDADE (Futuro) ---
    const todayStr = getLocalDateISO(new Date());
    const projectedDates = calculateSRSDates(todayStr);
    const limit = getDynamicLimit(appData);
    const loadMap = getCurrentLoadMap();
    
    const isRadarSafe = !projectedDates.some(d => (loadMap[d] || 0) >= limit);

    // --- GUARDA 2: O PERFIL DE RITMO (Cadência) ---
    let addedToday = 0;
    let addedYesterday = 0;

    const todayObj = new Date(todayStr + 'T00:00:00');
    const yesterdayObj = new Date(todayObj);
    yesterdayObj.setDate(yesterdayObj.getDate() - 1);
    const yesterdayStr = getLocalDateISO(yesterdayObj);

    // Conta quantos versículos foram INICIADOS hoje e ontem
    appData.verses.forEach(v => {
        if (v.startDate === todayStr) addedToday++;
        if (v.startDate === yesterdayStr) addedYesterday++;
    });

    let isCadenceSafe = false;
    let blockReason = ""; 

    if (interval === 1) { 
        // INTENSO: Até 2 por dia
        isCadenceSafe = addedToday < 2;
        if (!isCadenceSafe) blockReason = "Você já atingiu o limite de 2 versículos hoje (Plano Intenso).";
    } 
    else if (interval === 2) { 
        // MODERADO: Até 1 por dia
        isCadenceSafe = addedToday < 1;
        if (!isCadenceSafe) blockReason = "Você já inseriu 1 versículo hoje (Plano Moderado).";
    } 
    else if (interval === 3) { 
        // LEVE: Dia sim, dia não (0 hoje E 0 ontem)
        isCadenceSafe = (addedToday === 0 && addedYesterday === 0);
        if (!isCadenceSafe) blockReason = "Dia de descanso. Retorne amanhã (Plano Leve).";
    }

    // --- CONCORDÂNCIA DUPLA ---
    if (!isRadarSafe) {
        setPacingState(btn, 'blocked');
        btn.dataset.blockReason = "Radar sobrecarregado. Priorize as revisões pendentes.";
    } 
    else if (!isCadenceSafe) {
        setPacingState(btn, 'blocked');
        btn.dataset.blockReason = blockReason;
    } 
    else {
        setPacingState(btn, 'ready');
        btn.dataset.blockReason = ""; 
    }
}

function setPacingState(btn, state) {
    btn.classList.remove('is-ready', 'is-blocked');
    btn.classList.add(`is-${state}`);
}

export function openPlanModal() { document.getElementById('planModal').style.display = 'flex'; updatePacingUI(); }
export function closePlanModal() { document.getElementById('planModal').style.display = 'none'; }
export function selectPlan(days) {
    appData.settings.planInterval = days;
    saveToStorage();
    if(window.saveSettingsToFirestore) window.saveSettingsToFirestore(appData.settings);
    updatePacingUI();
    closePlanModal();
}

export function openRadarModal() { updateRadar(); document.getElementById('radarModal').style.display = 'flex'; }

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
                <h4>v${log.version} <small style="opacity:0.6; font-size:0.8rem;">${log.date.split('-').reverse().join('/')}</small></h4>
                <p style="font-weight:bold; margin-bottom:10px;">${log.title}</p>
                <ul>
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
    const term = inputEl.value.toLowerCase();
    const rows = document.querySelectorAll('#historyTableBody tr');
    if (!rows) return;
    
    rows.forEach(row => {
        const text = row.innerText.toLowerCase();
        row.style.display = text.includes(term) ? '' : 'none';
    });
}

export function closeConflictModal() {
    const modal = document.getElementById('conflictModal');
    if (modal) modal.style.display = 'none';
}

export function confirmSmartReschedule() {
    if (!pendingVerseData.value) return;

    const data = pendingVerseData.value;
    const limit = getDynamicLimit(appData);
    const loadMap = getCurrentLoadMap();
    let optimizedDates = [];

    data.dates.forEach(d => {
        let searchDate = d;
        while ((loadMap[searchDate] || 0) >= limit) {
            let dateObj = new Date(searchDate + 'T00:00:00');
            dateObj.setDate(dateObj.getDate() + 1);
            searchDate = getLocalDateISO(dateObj); 
        }
        optimizedDates.push(searchDate);
        loadMap[searchDate] = (loadMap[searchDate] || 0) + 1; 
    });

    optimizedDates.sort();
    closeConflictModal();
    finalizeSave(data.ref, data.text, data.startDate, optimizedDates);
    setPendingVerseData(null);
}

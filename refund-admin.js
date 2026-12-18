// ============================================================
// REFUND FORM & ADMIN
// ============================================================

// 환불 건엔 접수 당시 매장명이 저장되므로, 이후 매장명 띄어쓰기가 바뀌어도 찾도록 공백 무시하고 비교
// ponytail: 이름 자체가 바뀌면 못 찾음 — 그땐 환불 건에 매장 no를 저장하도록 바꿀 것
function findStoreByName(name) {
  const key = (name || '').replace(/\s/g, '');
  return STORES.find(s => (s.name || '').replace(/\s/g, '') === key);
}

// 입금일 목록 저장/로드 (Supabase settings 테이블, JSON 배열)
// 3영업일 전 계산 (주말 + 등록된 휴무일/공휴일 모두 제외)
function calcShinsinDate(dateStr, blockedDates) {
  if (!dateStr) return '';
  const blocked = blockedDates || BLOCKED_DATE_SET || new Set();
  const d = new Date(dateStr);
  let count = 0;
  while (count < 3) {
    d.setDate(d.getDate() - 1);
    const day = d.getDay();
    const ds = d.toISOString().split('T')[0];
    if (day !== 0 && day !== 6 && !blocked.has(ds)) count++;
  }
  return d.toISOString().split('T')[0];
}

// 주어진 날짜의 "직전 영업일" (주말/휴무일/공휴일 제외) — 상신 알림을 언제부터 띄울지 계산할 때 사용
function previousWorkingDay(dateStr, blockedDates) {
  const blocked = blockedDates || BLOCKED_DATE_SET || new Set();
  const d = new Date(dateStr);
  do {
    d.setDate(d.getDate() - 1);
    var day = d.getDay();
    var ds = d.toISOString().split('T')[0];
  } while (day === 0 || day === 6 || blocked.has(ds));
  return ds;
}

// ============================================================
// 입금일 / 휴무일 / 공휴일 관리 (달력 클릭으로 등록/해제)
// ============================================================
let BLOCKED_DAYS_MAP = new Map(); // date -> 'off' | 'holiday'
let PAYMENT_DATE_SET = new Set();
let blockedMode = 'payment'; // 'payment' | 'off' | 'holiday'
let blockedCalYear, blockedCalMonth; // 0-based month

async function getBlockedDays() {
  try {
    return await sbFetch('blocked_days?select=date,type&order=date.asc') || [];
  } catch(e) { return []; }
}

// 달력 표시색 (가이드 색): 입금일 초록 · 내 휴무일 파랑 · 공휴일 빨강 — 범례의 .mark-dot과 같은 색
const BLOCKED_MODE_COLORS = { payment: 'var(--accent)', off: 'var(--accent2)', holiday: 'var(--danger)' };

function setBlockedMode(mode) {
  blockedMode = mode;
  ['payment', 'off', 'holiday'].forEach(m => document.getElementById('blocked-mode-' + m)?.classList.toggle('on', mode === m));
}

function shiftBlockedCalendar(delta) {
  blockedCalMonth += delta;
  if (blockedCalMonth < 0) { blockedCalMonth = 11; blockedCalYear--; }
  if (blockedCalMonth > 11) { blockedCalMonth = 0; blockedCalYear++; }
  renderBlockedCalendarGrid();
}

async function toggleBlockedDate(dateStr) {
  try {
    if (blockedMode === 'payment') {
      let dates = await getPaymentDates();
      dates = dates.includes(dateStr) ? dates.filter(d => d !== dateStr) : [...dates, dateStr];
      await savePaymentDates(dates);
      await renderPaymentDateList();
    } else {
      if (BLOCKED_DAYS_MAP.get(dateStr) === blockedMode) {
        await sbFetch(`blocked_days?date=eq.${dateStr}`, { method: 'DELETE', prefer: 'return=minimal' });
      } else {
        await sbFetch('blocked_days?on_conflict=date', {
          method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal',
          body: JSON.stringify({ date: dateStr, type: blockedMode }),
        });
      }
      await renderBlockedDaysList();
    }
  } catch(e) { showToast('저장 실패: ' + e.message, 'error'); }
}

async function renderBlockedDaysList() {
  const days = await getBlockedDays();
  BLOCKED_DATE_SET = new Set(days.map(d => d.date));
  BLOCKED_DAYS_MAP = new Map(days.map(d => [d.date, d.type]));
  if (blockedCalYear === undefined) {
    const now = new Date();
    blockedCalYear = now.getFullYear();
    blockedCalMonth = now.getMonth();
  }
  renderBlockedCalendarGrid();
}

function renderBlockedCalendarGrid() {
  const grid = document.getElementById('blocked-calendar');
  const titleEl = document.getElementById('blocked-cal-title');
  if (!grid || !titleEl) return;
  titleEl.textContent = `${blockedCalYear}년 ${blockedCalMonth + 1}월`;
  const first = new Date(blockedCalYear, blockedCalMonth, 1);
  const startDow = first.getDay();
  const daysInMonth = new Date(blockedCalYear, blockedCalMonth + 1, 0).getDate();
  let html = ['일','월','화','수','목','금','토']
    .map(l => `<div class="cal-dow">${l}</div>`).join('');
  for (let i = 0; i < startDow; i++) html += '<div></div>';
  for (let day = 1; day <= daysInMonth; day++) {
    const ds = `${blockedCalYear}-${String(blockedCalMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const isPayment = PAYMENT_DATE_SET.has(ds);
    const type = BLOCKED_DAYS_MAP.get(ds);
    const marked = isPayment ? 'payment' : type;
    const overlap = isPayment && type;
    // 입금일과 휴무일/공휴일이 겹치는 날은 대각선으로 둘 다 표시
    const bg = overlap
      ? `linear-gradient(135deg, ${BLOCKED_MODE_COLORS.payment} 50%, ${BLOCKED_MODE_COLORS[type]} 50%)`
      : marked ? BLOCKED_MODE_COLORS[marked] : 'transparent';
    html += `<div class="cal-day${marked ? ' marked' : ''}${overlap ? ' overlap' : ''}" onclick="toggleBlockedDate('${ds}')" title="${overlap ? '입금일 + ' + (type === 'holiday' ? '공휴일' : '내 휴무일') : ''}"${marked ? ` style="background:${bg};"` : ''}>${day}</div>`;
  }
  grid.innerHTML = html;
}

// 공공데이터포털 "특일 정보" API (한국천문연구원) — 공휴일 자동 등록에 사용
const SPCDE_API_KEY = 'wfsY%2FxL5nwJ%2FcSJ6SrQJvVYT9vqFSrXc%2B2%2BMwlo65tL9VP1uvn8mW2Kxueju0LR7vq2FT4j%2BhRMd9%2FprhocD%2FA%3D%3D';

async function fetchOfficialHolidays(year) {
  const url = `https://apis.data.go.kr/B090041/openapi/service/SpcdeInfoService/getRestDeInfo?serviceKey=${SPCDE_API_KEY}&solYear=${year}&numOfRows=100&_type=json`;
  const res = await fetch(url);
  const data = await res.json();
  if (data.response?.header?.resultCode !== '00') {
    throw new Error(data.response?.header?.resultMsg || 'API 오류');
  }
  const items = data.response.body.items?.item;
  if (!items) return [];
  const arr = Array.isArray(items) ? items : [items];
  return arr.filter(i => i.isHoliday === 'Y').map(i => ({
    date: String(i.locdate).replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3'),
    name: i.dateName,
  }));
}

async function autoRegisterHolidays() {
  const year = blockedCalYear || new Date().getFullYear();
  let holidays;
  try {
    holidays = await fetchOfficialHolidays(year);
  } catch (e) {
    showToast('공휴일 정보를 불러오지 못했습니다: ' + e.message, 'error', 4000);
    return;
  }
  if (!holidays.length) { showToast(`${year}년 공휴일 정보가 없습니다`, 'warn'); return; }

  showConfirmModal(
    `${year}년 공휴일 자동 등록`,
    `공공데이터포털에서 확인한 ${year}년 공휴일 ${holidays.length}일을 일괄 등록합니다.\n(${holidays.map(h => h.name).join(', ')})\n이미 등록된 날짜는 공휴일로 덮어씁니다. 계속할까요?`,
    async () => {
      try {
        await sbFetch('blocked_days?on_conflict=date', {
          method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal',
          body: JSON.stringify(holidays.map(h => ({ date: h.date, type: 'holiday' }))),
        });
        showToast(`${year}년 공휴일이 등록되었습니다`, 'success');
        await renderBlockedDaysList();
      } catch(e) { showToast('등록 실패: ' + e.message, 'error'); }
    },
    { okLabel: '등록' }
  );
}

// ============================================================
// 상신 알림 배너
// ============================================================
async function checkShinsinReminder() {
  try {
    const dates = await getPaymentDates();
    const todayStr = new Date().toISOString().split('T')[0];
    const future = dates.filter(d => d >= todayStr);
    if (!future.length) return;

    const shinsinDate = calcShinsinDate(future[0]);
    const reminderStart = previousWorkingDay(shinsinDate);
    if (todayStr < reminderStart) return;

    const rows = await sbFetch('refund_requests?select=id,처리완료,환불방법,상신예정일');
    const target = (rows || []).filter(r => !r.처리완료 && (r.환불방법 === '계좌입금' || r.환불방법 === '계좌 입금') && r.상신예정일);
    if (!target.length) return;

    if (localStorage.getItem('shinsinBannerDismissed') === todayStr) return;

    const isDue = todayStr >= shinsinDate;
    const text = isDue
      ? `오늘은 상신 예정일입니다 (${shinsinDate}) — 처리 대기 ${target.length}건`
      : `상신 예정일이 ${shinsinDate}로 다가옵니다 — 처리 대기 ${target.length}건`;
    const banner = document.getElementById('shinsin-banner');
    banner.classList.toggle('due', isDue);   // 색은 CSS(.notice-bar / .due)
    document.getElementById('shinsin-banner-kicker').textContent = isDue ? 'DUE TODAY' : 'NOTICE';
    document.getElementById('shinsin-banner-text').innerHTML = isDue
      ? `오늘이 상신 예정일 <b>${shinsinDate}</b> · 처리 대기 <b>${target.length}건</b>`
      : `상신 예정일 <b>${shinsinDate}</b> 다가옴 · 처리 대기 <b>${target.length}건</b>`;
    banner.style.display = 'flex';
    showToast(text, isDue ? 'error' : 'warn', 5000);
  } catch (e) { /* 알림은 부가 기능이라 조용히 실패 */ }
}

function dismissShinsinBanner() {
  localStorage.setItem('shinsinBannerDismissed', new Date().toISOString().split('T')[0]);
  document.getElementById('shinsin-banner').style.display = 'none';
}

async function getPaymentDates() {
  try {
    const result = await sbFetch('settings?key=eq.paymentDates&select=value');
    const val = result?.[0]?.value;
    if (!val) return [];
    const arr = JSON.parse(val);
    return Array.isArray(arr) ? arr.sort() : [];
  } catch(e) { return []; }
}

async function savePaymentDates(dates) {
  const value = JSON.stringify(dates.sort());
  try {
    await sbFetch('settings?key=eq.paymentDates', { method: 'DELETE', prefer: 'return=minimal' });
    await sbFetch('settings', {
      method: 'POST', prefer: 'return=minimal',
      body: JSON.stringify({ key: 'paymentDates', value, updated_at: new Date().toISOString() }),
    });
  } catch(e) { showToast('저장 실패: ' + e.message); }
}

// ============================================================
// 상신 내용 생성 "학습" — 관리자가 직접 다듬은 결과물을 예시로 저장해두고
// 다음 생성 시 few-shot 예시로 함께 넘겨서 AI가 스타일을 참고하게 함
// ============================================================
async function getShinsinExamples() {
  try {
    const result = await sbFetch('settings?key=eq.shinsinExamples&select=value');
    const val = result?.[0]?.value;
    if (!val) return [];
    const arr = JSON.parse(val);
    return Array.isArray(arr) ? arr : [];
  } catch(e) { return []; }
}

async function saveShinsinExamplesList(examples) {
  const value = JSON.stringify(examples);
  try {
    await sbFetch('settings?key=eq.shinsinExamples', { method: 'DELETE', prefer: 'return=minimal' });
    await sbFetch('settings', {
      method: 'POST', prefer: 'return=minimal',
      body: JSON.stringify({ key: 'shinsinExamples', value, updated_at: new Date().toISOString() }),
    });
  } catch(e) { showToast('학습 예시 저장 실패: ' + e.message); throw e; }
}

let _lastShinsinCasesText = '';

async function saveShinsinExampleFromCurrent() {
  const finalText = document.getElementById('shinsin-content-text').value.trim();
  if (!finalText) { showToast('저장할 내용이 없습니다', 'warn'); return; }
  if (!_lastShinsinCasesText) { showToast('참고할 원본 접수 목록 정보가 없습니다. 다시 생성해주세요', 'warn'); return; }
  const btn = document.getElementById('shinsin-learn-btn');
  btn.disabled = true; btn.textContent = '저장 중...';
  try {
    const examples = await getShinsinExamples();
    examples.push({ cases: _lastShinsinCasesText, output: finalText, savedAt: new Date().toISOString() });
    // 최근 5개까지만 유지 (오래된 예시는 자동 정리)
    const trimmed = examples.slice(-5);
    await saveShinsinExamplesList(trimmed);
    showToast('학습 예시로 저장했습니다. 다음 생성 시 이 스타일을 참고합니다', 'success', 3500);
    btn.textContent = '✓ 이 내용으로 학습 저장';
  } catch(e) {
    btn.textContent = '✓ 이 내용으로 학습 저장';
  } finally {
    btn.disabled = false;
  }
}

async function markPaymentDateSubmitted(date) {
  showConfirmModal(
    '상신 완료 처리',
    `${date} 입금일 상신을 완료 처리할까요?\n목록에서 제거되고 다음 입금일로 자동 전환됩니다.`,
    async () => {
      await removePaymentDate(date);
      logEvent('shinsin_done', date);
      showToast('상신 완료 처리되었습니다');
    },
    { okLabel: '완료 처리' }
  );
}

async function removePaymentDate(date) {
  let dates = await getPaymentDates();
  dates = dates.filter(d => d !== date);
  await savePaymentDates(dates);
  renderPaymentDateList();
}

async function renderPaymentDateList() {
  const dates = await getPaymentDates();
  PAYMENT_DATE_SET = new Set(dates);
  const todayStr = new Date().toISOString().split('T')[0];
  const future = dates.filter(d => d >= todayStr);

  // BLOCKED_DATE_SET 전역이 아직 로딩 전일 수 있어서, 여기선 직접 새로 받아와 사용한다.
  const blocked = new Set((await getBlockedDays()).map(d => d.date));

  const shinsinEl = document.getElementById('next-shinsin-date');
  if (shinsinEl) shinsinEl.textContent = future.length ? calcShinsinDate(future[0], blocked) : '-';

  const summaryEl = document.getElementById('admin-payment-summary');
  if (summaryEl) {
    if (!future.length) {
      summaryEl.innerHTML = '<span style="color:var(--text3);">등록된 입금일이 없습니다</span>';
    } else {
      const next = future[0];
      const shinsin = calcShinsinDate(next, blocked);
      summaryEl.innerHTML = `다음 입금일 <strong>${next}</strong> · 다음 상신예정일 <strong>${shinsin}</strong>
        <button class="btn btn-sm btn-primary" onclick="markPaymentDateSubmitted('${next}')" style="margin-left:8px;">상신 완료</button>`;
    }
  }
  renderBlockedCalendarGrid();
}

async function loadPaymentDate() {
  renderPaymentDateList();
}

async function getNextPaymentDate() {
  const dates = await getPaymentDates();
  const todayStr = new Date().toISOString().split('T')[0];
  const future = dates.filter(d => d >= todayStr);
  return future.length ? future[0] : null;
}

// 환불 방법 결정
function getRefundMethod() {
  if (!rfSelected || !rfDevice || !rfPayment && rfDevice !== '잔여론디페이') return '';
  const rondi = rfIsRondi(rfSelected);
  const isBonsa = rondi
    ? !(rfPayment === '현금' || rfPayment === '지역화폐')
    : rfDevice === '드라이스테이션';

  if (rfDevice === '잔여론디페이') return '계좌입금(잔여론디페이)';
  if (rfPayment === '현금') return '현금지급';
  if (rfPayment === '지역화폐') return '지역화폐환불';
  if (rfPayment === '론디페이') return '론디페이재지급';
  if (rfPayment === '카드') {
    if (isBonsa) return '본사계좌입금또는카드취소';
    return '카드취소';
  }
  return '';
}

function onRefundMethodChange() {
  const method = document.getElementById('rform-method-select').value;
  document.getElementById('rform-card-section').style.display = method === '카드취소' ? '' : 'none';
  document.getElementById('rform-account-section').style.display = method === '현금입금' ? '' : 'none';
  document.getElementById('rform-shinsin-wrap').style.display = 'none';
}

async function openRefundForm() {
  // 론디페이 결제 시 접수 불가 경고
  if (rfPayment === '론디페이') {
    document.getElementById('rondi-alert-overlay').style.display = 'flex';
    return;
  }
  // 론디원 + 카드 결제 시 경고 (체크박스는 절차 확인용, 본사/점주 분류에는 영향 없음)
  if (rfIsRondi(rfSelected) && rfPayment === '카드') {
    document.getElementById('rondi-card-exception-check').checked = false;
    document.getElementById('rondi-card-proceed-btn').disabled = true;
    document.getElementById('rondi-card-alert-overlay').style.display = 'flex';
    return;
  }
  await _openRefundFormCore();
}

let isPartialCancel = false;

async function openPartialCancelForm() {
  isPartialCancel = true;

  const today = new Date().toLocaleDateString('ko-KR', { year:'numeric', month:'2-digit', day:'2-digit' }).replace(/\. /g,'-').replace('.','');
  document.getElementById('rform-date').value = today;
  document.getElementById('rform-store').value = rfSelected?.name || '';
  const devLabel = rfDevice;
  document.getElementById('rform-device').value = devLabel;
  document.getElementById('rform-payment').value = rfPayment || '-';
  document.getElementById('rform-title').textContent = '부분 취소 요청';
  document.getElementById('rform-subtitle').textContent =
    `현재 입력된 매장(${rfSelected?.name}) 및 선택된 내용(${devLabel}${rfPayment ? ' · ' + rfPayment : ''})을 기준으로 부분 취소를 요청합니다.`;

  // 기기번호 필드
  const needDevNum = rfDevice === '세탁기' || rfDevice === '건조기';
  document.getElementById('rform-devnum-wrap').style.display = needDevNum ? '' : 'none';
  document.getElementById('rform-devnum').value = '';

  // 환불방법: 부분취소 고정, 카드+계좌 정보 모두 표시
  const methodReadonly = document.getElementById('rform-method-readonly');
  const methodSelect = document.getElementById('rform-method-select');
  methodReadonly.value = '부분취소';
  methodReadonly.style.display = '';
  methodSelect.style.display = 'none';
  document.getElementById('rform-card-section').style.display = '';
  document.getElementById('rform-account-section').style.display = '';
  document.getElementById('rform-shinsin-wrap').style.display = 'none';

  resetRefundFormInputs();
}

// 폼 입력값·오류 표시를 비우고 창을 연다
function resetRefundFormInputs() {
  RFORM_INPUT_IDS.forEach(id => { const el = document.getElementById(id); el.value = ''; el.classList.remove('invalid'); });
  document.getElementById('rform-error').style.display = 'none';
  document.getElementById('rform-submit-btn').disabled = false;
  document.getElementById('rform-submit-btn').textContent = '접수 완료';
  document.getElementById('refund-form-overlay').style.display = 'flex';
  document.getElementById('refund-form-overlay').style.alignItems = 'flex-start';
}

async function _openRefundFormCore() {
  isPartialCancel = false;
  document.getElementById('rform-title').textContent = '환불 접수';

  // 입금일 로드 (가장 가까운 미래 입금일)
  const payDate = await getNextPaymentDate();

  const today = new Date().toLocaleDateString('ko-KR', { year:'numeric', month:'2-digit', day:'2-digit' }).replace(/\. /g,'-').replace('.','');
  document.getElementById('rform-date').value = today;
  document.getElementById('rform-store').value = rfSelected?.name || '';
  const devLabel = rfDevice === '잔여론디페이' ? '잔여 론디페이' : rfDevice;
  document.getElementById('rform-device').value = devLabel;
  document.getElementById('rform-payment').value = rfDevice === '잔여론디페이' ? '카드' : (rfPayment || '-');
  document.getElementById('rform-subtitle').textContent =
    `현재 입력된 매장(${rfSelected?.name}) 및 선택된 내용(${devLabel}${rfPayment ? ' · ' + rfPayment : ''})을 기준으로 환불됩니다.`;

  // 기기번호 필드
  const needDevNum = rfDevice === '세탁기' || rfDevice === '건조기';
  document.getElementById('rform-devnum-wrap').style.display = needDevNum ? '' : 'none';
  document.getElementById('rform-devnum').value = '';

  // 본사/점주 판단
  // 론디원 매장은 현금/지역화폐 결제를 제외하면 항상 본사 부담 (예외 확인 체크박스는 분류에 영향 없음)
  const rondi = rfIsRondi(rfSelected);
  const isBonsa = rfDevice === '잔여론디페이'
    ? (rfIsDirect(rfSelected) || rondi)
    : rfIsDirect(rfSelected) ? true
    : rondi
      ? !(rfPayment === '현금' || rfPayment === '지역화폐')
      : rfDevice === '드라이스테이션';

  const methodReadonly = document.getElementById('rform-method-readonly');
  const methodSelect = document.getElementById('rform-method-select');

  if (isBonsa) {
    // 본사: 계좌 입금 고정
    methodReadonly.value = '계좌입금';
    methodReadonly.style.display = '';
    methodSelect.style.display = 'none';
    document.getElementById('rform-card-section').style.display = 'none';
    document.getElementById('rform-account-section').style.display = '';
    // 다음 입금일
    const shinsinWrap = document.getElementById('rform-shinsin-wrap');
    shinsinWrap.style.display = payDate ? '' : 'none';
    if (payDate) document.getElementById('rform-shinsin').value = payDate;
  } else {
    // 점주: 카드 취소 / 현금 입금 선택
    methodReadonly.style.display = 'none';
    methodSelect.style.display = '';
    methodSelect.value = '카드취소';
    document.getElementById('rform-card-section').style.display = '';
    document.getElementById('rform-account-section').style.display = 'none';
    document.getElementById('rform-shinsin-wrap').style.display = 'none';
  }

  resetRefundFormInputs();
}

const RFORM_INPUT_IDS = ['rform-manager','rform-type','rform-cause','rform-reason','rform-usedate','rform-customer-no','rform-member',
  'rform-devnum','rform-cardco','rform-cardno','rform-appno','rform-appdate','rform-cardamt',
  'rform-bank','rform-accno','rform-holder','rform-accamt'];

// 빨간 테두리는 그 칸을 고치면 바로 지운다
document.getElementById('refund-form-overlay').addEventListener('input', e => e.target.classList.remove('invalid'));

// 입력한 내용이 있으면 버리기 전에 확인 (force: 접수 완료 후 닫을 때)
function closeRefundForm(force) {
  const close = () => { document.getElementById('refund-form-overlay').style.display = 'none'; };
  const dirty = RFORM_INPUT_IDS.some(id => document.getElementById(id).value.trim());
  if (force === true || !dirty) return close();
  showConfirmModal('작성 중인 내용을 버릴까요?', '닫으면 입력한 내용이 모두 사라집니다.', close, { okLabel: '버리고 닫기', tone: 'warn' });
}

function closeRefundDetail() {
  const close = () => { document.getElementById('refund-detail-overlay').style.display = 'none'; };
  const editing = document.getElementById('refund-detail-actions-edit').style.display !== 'none';
  if (!editing) return close();
  showConfirmModal('수정 중인 내용을 버릴까요?', '저장하지 않은 수정 내용이 사라집니다.', close, { okLabel: '버리고 닫기', tone: 'warn' });
}

async function submitRefundForm() {
  const manager = document.getElementById('rform-manager').value.trim();
  const cause = document.getElementById('rform-cause').value.trim();
  const reason = document.getElementById('rform-reason').value.trim();
  const member = document.getElementById('rform-member').value;
  // * 표시된 칸 중 화면에 보이는 칸만 필수 (부분 취소는 카드/계좌 중 해당하는 쪽만 쓰므로 제외)
  const required = ['rform-manager','rform-devnum','rform-type','rform-cause','rform-reason','rform-customer-no','rform-member'];
  if (!isPartialCancel) required.push('rform-cardco','rform-cardno','rform-appdate','rform-cardamt','rform-bank','rform-accno','rform-holder','rform-accamt');
  RFORM_INPUT_IDS.forEach(id => document.getElementById(id).classList.remove('invalid'));
  const missing = required.map(id => document.getElementById(id)).filter(el => el.offsetParent !== null && !el.value.trim());
  if (missing.length) {
    missing.forEach(el => el.classList.add('invalid'));
    const names = missing.map(el => el.closest('.fg').querySelector('label').textContent.replace(/[*(].*$/, '').trim());
    const err = document.getElementById('rform-error');
    err.textContent = '필수 항목을 입력해 주세요: ' + names.join(', ');
    err.style.display = 'block';
    missing[0].focus();
    return;
  }

  const methodReadonly = document.getElementById('rform-method-readonly');
  const methodSelect = document.getElementById('rform-method-select');
  const method = methodReadonly.style.display !== 'none' ? methodReadonly.value : methodSelect.value;
  const isCard = method === '카드취소' || method === '카드 취소' || isPartialCancel;
  const isAccount = method === '계좌입금' || method === '현금입금' || isPartialCancel;
  const devNum = document.getElementById('rform-devnum').value;

  const payload = {
    접수일자: document.getElementById('rform-date').value,
    담당자명: manager,
    매장명: document.getElementById('rform-store').value,
    사용기기: document.getElementById('rform-device').value,
    기기번호: devNum || null,
    결제수단: document.getElementById('rform-payment').value,
    환불방법: method,
    문의유형: document.getElementById('rform-type').value.trim(),
    상세원인: cause,
    취소사유: reason,
    // 달력 입력값 "2026-12-08T14:30" → 기존 형식 "2026-12-08 14:30"으로 저장
    이용일시: document.getElementById('rform-usedate').value.replace('T', ' ') || null,
    고객번호: document.getElementById('rform-customer-no').value.trim() || null,
    회원여부: member,
    카드사명: isCard ? document.getElementById('rform-cardco').value.trim() : null,
    카드번호: isCard ? document.getElementById('rform-cardno').value.trim() : null,
    승인번호: isCard ? document.getElementById('rform-appno').value.trim() : null,
    승인일시: isCard ? document.getElementById('rform-appdate').value.replace('T', ' ') : null,
    최종취소금액: isCard ? document.getElementById('rform-cardamt').value.trim() : null,
    은행명: isAccount ? document.getElementById('rform-bank').value.trim() : null,
    계좌번호: isAccount ? document.getElementById('rform-accno').value.trim() : null,
    예금주: isAccount ? document.getElementById('rform-holder').value.trim() : null,
    최종환불금액: isAccount ? document.getElementById('rform-accamt').value.trim() : null,
    상신예정일: (method === '계좌입금' || method === '계좌 입금') && (rfIsRondi(rfSelected) || rfDevice === '드라이스테이션' || rfIsDirect(rfSelected)) ? (document.getElementById('rform-shinsin').value || null) : null,
    처리완료: false,
  };

  const btn = document.getElementById('rform-submit-btn');
  btn.disabled = true;
  btn.textContent = '접수 중...';

  try {
    const result = await sbFetch('refund_requests', {
      method: 'POST',
      prefer: 'return=representation',
      body: JSON.stringify(payload),
    });
    const savedId = Array.isArray(result) && result[0] ? result[0].id : null;
    closeRefundForm(true);
    logEvent('refund_submit', `${payload.매장명} | ${payload.사용기기} | ${payload.환불방법}`);
    const rondi = rfIsRondi(rfSelected);
    const isJumju = !rondi || (rondi && (rfPayment === '현금' || rfPayment === '지역화폐')) || isPartialCancel;
    if (isJumju) {
      showTemplateModal({ ...payload, id: savedId });
    } else {
      showToast('✅ 환불 접수가 완료되었습니다');
    }
  } catch(e) {
    const err = document.getElementById('rform-error');
    err.textContent = '접수 실패: ' + e.message;
    err.style.display = 'block';
    btn.disabled = false;
    btn.textContent = '접수 완료';
  }
}

// 번호 필요 없는 기기
const NO_NUM_DEVICES = new Set(['자판기','동전교환기','드라이스테이션','잔여 론디페이']);

function buildDeviceLabel(device, devNum) {
  if (NO_NUM_DEVICES.has(device)) return device;
  return devNum ? `${device} ${devNum}번` : device;
}

function showTemplateModal(p) {
  const devLabel = buildDeviceLabel(p.사용기기, p.기기번호);
  const isCard = p.환불방법 === '카드취소' || p.환불방법 === '카드 취소';
  const isRondiPay = p.사용기기 === '잔여 론디페이';
  const isPartial = p.환불방법 === '부분취소';
  let tmpl = '';

  if (isPartial) {
    tmpl = `안녕하세요 경영주님
런드리24 고객센터 ${p.담당자명}입니다.

고객님께서 요청하신 ${devLabel} 부분 환불 요청드립니다.

- 매장명: ${p.매장명}
- 사용장비: ${devLabel}
- 결제수단: ${p.결제수단}
- 사유: ${p.취소사유}

[환불 정보]
• 카드사: ${p.카드사명 || ''}
• 카드번호: ${p.카드번호 || ''}

• 결제된 금액: ${p.최종취소금액 || ''}원
• 결제/이용 시간: ${p.승인일시 || ''}
• 승인번호: ${p.승인번호 || ''}

혹시나 부분 취소가 어려우신 경우 아래 계좌로 환불 부탁드립니다.

• 계좌번호: ${p.계좌번호 || ''}
• 은행명: ${p.은행명 || ''}
• 예금주: ${p.예금주 || ''}

위 내용 확인 부탁드리며, 환불 진행 후 회신은 꼭 하단의 채팅상담 링크로 접속하시어 말씀 부탁드리겠습니다.

감사합니다.`;
  } else if (isRondiPay && isCard) {
    // 잔여 론디페이 카드 취소
    tmpl = `안녕하세요 경영주님,
런드리24 고객센터 ${p.담당자명}입니다.

${p.매장명} 이용하시는 고객님께서 잔여론디페이 카드 환불 접수하셨습니다. 환불 부탁드립니다.

- 매장명: ${p.매장명}
- 사유: ${p.취소사유}
- 카드사: ${p.카드사명 || ''}
- 카드번호: ${p.카드번호 || ''}
- 카드승인번호: ${p.승인번호 || ''}
- 승인일시: ${p.승인일시 || ''}
- 결제 금액: ${p.최종취소금액 || ''}원
- 고객 연락처: ${p.고객번호 || ''}

위 내용 확인 부탁드리며, 결제 취소 후 회신은 꼭 하단의 채팅상담 링크로 접속하시어 말씀 부탁드리겠습니다.

감사합니다.`;
  } else if (isRondiPay && !isCard) {
    // 잔여 론디페이 현금 환불
    tmpl = `안녕하세요 경영주님
런드리24 고객센터 ${p.담당자명}입니다.

${p.매장명} 이용하시는 고객님께서 잔여론디페이 환불 접수하셨습니다. 환불 부탁드립니다.

[ 환불 정보 ]
 - 전화번호 : ${p.고객번호 || ''}
 - 예금주명 : ${p.예금주 || ''}
 - 은행명 : ${p.은행명 || ''}
 - 계좌번호 : ${p.계좌번호 || ''}
 - 환불 금액 : ${p.최종환불금액 || ''}원

위 내용 확인 부탁드리며, 환불 하신 후 회신은 꼭 하단의 채팅상담 링크로 접속하시어 말씀 부탁드리겠습니다.

감사합니다.`;
  } else if (isCard) {
    // 기기 카드 취소
    tmpl = `안녕하세요 경영주님,
런드리24 고객센터 ${p.담당자명}입니다.

고객님께서 카드결제하신 ${devLabel} 환불 요청드립니다.

- 매장명: ${p.매장명}
- 이용일시: ${p.이용일시 || ''}
- 사용장비: ${devLabel}
- 결제수단: ${p.결제수단}
- 사유: ${p.취소사유}
- 카드사: ${p.카드사명 || ''}
- 카드번호: ${p.카드번호 || ''}
- 카드승인번호: ${p.승인번호 || ''}
- 승인일시: ${p.승인일시 || ''}
- 결제 금액: ${p.최종취소금액 || ''}원
- 고객 연락처: ${p.고객번호 || ''}

위 내용 확인 부탁드리며, 결제 취소 후 회신은 꼭 하단의 채팅상담 링크로 접속하시어 말씀 부탁드리겠습니다.

감사합니다.`;
  } else {
    // 기기 현금 환불 (계좌 입금)
    tmpl = `안녕하세요 경영주님
런드리24 고객센터 ${p.담당자명}입니다.

고객님의 ${devLabel} 환불 요청드립니다.

- 매장명: ${p.매장명}
- 이용일시: ${p.이용일시 || ''}
- 사용장비: ${devLabel}
- 결제수단: ${p.결제수단}
- 사유: ${p.취소사유}

[ 환불 정보 ]
 - 고객번호 : ${p.고객번호 || ''}
 - 예금주명 : ${p.예금주 || ''}
 - 은행명 : ${p.은행명 || ''}
 - 계좌번호 : ${p.계좌번호 || ''}
 - 환불 금액 : ${p.최종환불금액 || ''}원

위 내용 확인 부탁드리며, 환불 진행 후 회신은 꼭 하단의 채팅상담 링크로 접속하시어 말씀 부탁드리겠습니다.

감사합니다.`;
  }

  document.getElementById('template-content').textContent = tmpl;
  document.getElementById('template-copy-btn').textContent = '복사하기';
  document.getElementById('template-overlay').style.display = 'flex';

  // 템플릿 Supabase에 저장
  if (p.id) {
    sbFetch(`refund_requests?id=eq.${p.id}`, {
      method: 'PATCH',
      prefer: 'return=minimal',
      body: JSON.stringify({ 템플릿: tmpl }),
    }).catch(() => {});
  }
}

function copyTemplate() {
  const text = document.getElementById('template-content').textContent;
  navigator.clipboard.writeText(text).then(() => {
    const btn = document.getElementById('template-copy-btn');
    btn.textContent = '✅ 복사됨!';
    setTimeout(() => btn.textContent = '복사하기', 2000);
  });
}

// 어드민 환불 목록
let refundList = [];
let refundSortKey = null;
let refundSortDir = 1;
// '처리 미완료' 보기에서 방금 완료한 건은 바로 사라지지 않게 남겨둔다 (새로고침·필터 변경 시 정리)
let justDoneIds = new Set();
document.getElementById('refund-filter-shinsin').addEventListener('change', () => justDoneIds.clear());
let openMonths = null; // 펼쳐진 월 (처음엔 이번 달만, 없으면 가장 최근 달)

// 3000 → "3,000원" (숫자가 아니면 그대로, 비어 있으면 '')
function fmtWon(v) {
  if (v === null || v === undefined || v === '') return '';
  const n = Number(String(v).replace(/,/g, ''));
  return isNaN(n) ? String(v) : n.toLocaleString('ko-KR') + '원';
}

function toggleSort(key) {
  if (refundSortKey === key) { refundSortDir *= -1; }
  else { refundSortKey = key; refundSortDir = 1; }
  ['_idx','사용기기','상신예정일'].forEach(k => {
    const el = document.getElementById('sort-icon-' + k);
    if (el) el.textContent = k === refundSortKey ? (refundSortDir === 1 ? '↑' : '↓') : '↕';
  });
  renderRefundList();
}

async function loadRefundList() {
  justDoneIds.clear();
  document.getElementById('refund-list-loading').style.display = 'block';
  document.getElementById('refund-list-wrap').style.display = 'none';
  try {
    refundList = await sbFetch('refund_requests?select=*&order=created_at.desc');
    renderRefundList();
  } catch(e) {
    document.getElementById('refund-list-loading').textContent = '불러오기 실패: ' + e.message;
  }
}

function renderRefundList() {
  const filter = document.getElementById('refund-filter-shinsin').value;
  const q = document.getElementById('refund-search').value.trim();
  const qc = document.getElementById('refund-search-customer').value.trim();
  let list = refundList.map((r, i) => ({ ...r, _idx: refundList.length - i }));
  if (filter !== 'all') list = list.filter(r => (r.처리완료 ? 'Y' : 'N') === filter || justDoneIds.has(String(r.id)));
  if (q) list = list.filter(r => nameMatch(r.매장명, q));
  // 고객번호는 하이픈·띄어쓰기 없이 비교 (010-1234-5678 = 01012345678)
  if (qc) list = list.filter(r => nameMatch((r.고객번호 || '').replace(/-/g, ''), qc.replace(/-/g, '')));
  if (refundSortKey) {
    list.sort((a, b) => {
      const va = refundSortKey === '_idx' ? a._idx : (a[refundSortKey] || '');
      const vb = refundSortKey === '_idx' ? b._idx : (b[refundSortKey] || '');
      return va < vb ? -refundSortDir : va > vb ? refundSortDir : 0;
    });
  }

  document.getElementById('refund-list-count').textContent = `전체 ${list.length}건`;

  // 월별 그룹핑
  const groups = {};
  list.forEach(r => {
    const d = r.접수일자 || r.created_at || '';
    const month = d.slice(0, 7) || '날짜없음';
    if (!groups[month]) groups[month] = [];
    groups[month].push(r);
  });

  const tbody = document.getElementById('refund-list-tbody');
  if (!list.length) {
    tbody.innerHTML = '<tr><td colspan="12" style="text-align:center;padding:20px;color:var(--text3);">접수 내역이 없습니다</td></tr>';
  } else {
    let html = '';
    const monthKeys = Object.keys(groups).sort((a,b) => b.localeCompare(a));
    if (!openMonths) {
      const now = new Date();
      const cur = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      openMonths = new Set([monthKeys.includes(cur) ? cur : monthKeys[0]]);
    }
    monthKeys.forEach(month => {
      const isCollapsed = !(q || qc) && !openMonths.has(month); // 검색 중엔 전체 펼침
      // 입금예정일 있는 건만 (없는 건은 점주 처리 건이라 완료 여부를 통보받지 못하는 경우가 많음)
      const pending = groups[month].filter(r => r.상신예정일 && !r.처리완료).length;
      const label = month === '날짜없음' ? '날짜 없음' : month.replace('-', '년 ') + '월';
      html += `<tr style="background:var(--bg);">
        <td colspan="12" style="padding:8px 12px;font-size:12px;font-weight:800;color:var(--text2);cursor:pointer;user-select:none;" onclick="toggleMonth('${month}')">
          ${isCollapsed ? '▶' : '▼'} ${label} (${groups[month].length}건${pending ? ` · <span style="color:#b91c1c;">미완료 ${pending}</span>` : ''})
        </td>
      </tr>`;
      if (!isCollapsed) {
        groups[month].forEach(r => {
          html += `<tr${r.처리완료 ? ' class="row-done"' : ''} onclick="openRefundDetail('${r.id}')">
            <td style="padding:8px 10px;color:var(--text3);">${r._idx}</td>
            <td style="padding:8px 10px;white-space:nowrap;">${r.접수일자 || '-'}</td>
            <td style="padding:8px 10px;white-space:nowrap;">${r.담당자명 || '-'}</td>
            <td style="padding:8px 10px;font-weight:600;white-space:nowrap;">${r.매장명 || '-'}</td>
            <td style="padding:8px 10px;white-space:nowrap;">${r.사용기기 || '-'}${r.기기번호 ? ' ' + r.기기번호 : ''}</td>
            <td style="padding:8px 10px;">${r.결제수단 || '-'}</td>
            <td style="padding:8px 10px;white-space:nowrap;">${r.환불방법 || '-'}</td>
            <td style="padding:8px 10px;white-space:nowrap;text-align:right;">${fmtWon(r.최종취소금액 || r.최종환불금액) || '-'}</td>
            <td style="padding:8px 10px;">${r.고객번호 || '-'}</td>
            <td style="padding:8px 10px;"><span class="tt" data-tt="${(r.취소사유 || '').replace(/"/g, '&quot;')}"><span style="display:inline-block;max-width:130px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;vertical-align:bottom;">${r.취소사유 || '-'}</span></span></td>
            <td style="padding:8px 10px;white-space:nowrap;">${r.상신예정일 || '-'}</td>
            <td style="padding:8px 10px;text-align:center;white-space:nowrap;" onclick="event.stopPropagation()">
              ${r.처리완료
                ? `<button type="button" class="pill pill-done pill-sm pill-btn" onclick="toggleShinsin('${r.id}', false)" title="누르면 미완료로 되돌립니다">완료</button>`
                : `<input type="checkbox" onchange="toggleShinsin('${r.id}', true)" title="처리 완료로 표시" style="width:16px;height:16px;cursor:pointer;vertical-align:middle;">`}
            </td>
          </tr>`;
        });
      }
    });
    tbody.innerHTML = html;
  }
  document.getElementById('refund-list-loading').style.display = 'none';
  document.getElementById('refund-list-wrap').style.display = 'block';
}

function toggleMonth(month) {
  if (openMonths.has(month)) openMonths.delete(month);
  else openMonths.add(month);
  renderRefundList();
}

let currentDetailId = null;

function openRefundDetail(id) {
  currentDetailId = id;
  const r = refundList.find(x => x.id === id);
  if (!r) return;

  document.getElementById('refund-detail-title').textContent = r.매장명 || '환불 접수 상세';
  document.getElementById('refund-detail-subtitle').textContent = [r.접수일자, r.담당자명].filter(Boolean).join(' · ');

  const section = (title, rows) => !rows.some(Boolean) ? '' : `
    <div class="dl-section">
      <div class="dl-title">${title}</div>
      <div class="dl-box">
        ${rows.filter(Boolean).join('')}
      </div>
    </div>`;

  const row = (label, val, highlight) => (!val || val === '-') ? '' :
    `<div class="dl-row${highlight ? ' hl' : ''}">
      <span class="dl-label">${label}</span>
      <span class="dl-val">${val}</span>
    </div>`;

  const shinsinBadge = r.처리완료
    ? `<span class="pill pill-done">완료</span>`
    : `<span class="pill pill-wait">미완료</span>`;

  const content = `
    ${section('기본 정보', [
      row('접수일자', r.접수일자),
      row('담당자명', r.담당자명),
      row('매장명', r.매장명, true),
      row('사용기기', (r.사용기기 || '') + (r.기기번호 ? ' ' + r.기기번호 : '')),
      row('결제수단', r.결제수단),
      row('환불방법', r.환불방법, true),
      row('고객번호', r.고객번호),
      row('회원여부', r.회원여부),
    ])}
    ${section('접수 내용', [
      row('문의유형', r.문의유형),
      row('상세원인', r.상세원인),
      row('취소사유', r.취소사유),
      row('이용일시', r.이용일시),
    ])}
    ${(r.카드사명 || r.카드번호) ? section('카드 취소 정보', [
      row('카드사명', r.카드사명),
      row('카드번호', r.카드번호),
      row('승인번호', r.승인번호),
      row('승인일시', r.승인일시),
      row('최종취소금액', fmtWon(r.최종취소금액)),
    ]) : ''}
    ${(r.은행명 || r.계좌번호) ? section('계좌 환불 정보', [
      row('은행명', r.은행명),
      row('계좌번호', r.계좌번호),
      row('예금주', r.예금주),
      row('최종환불금액', fmtWon(r.최종환불금액)),
    ]) : ''}
    ${section('상신 정보', [
      row('입금예정일', r.상신예정일),
      `<div class="dl-row">
        <span class="dl-label">처리완료</span>
        ${shinsinBadge}
      </div>`,
    ])}
  `;
  document.getElementById('refund-detail-content').innerHTML = content;
  const tmplWrap = document.getElementById('refund-detail-template-wrap');
  if (r.템플릿) {
    document.getElementById('refund-detail-template').textContent = r.템플릿;
    tmplWrap.style.display = 'block';
  } else {
    tmplWrap.style.display = 'none';
  }
  document.getElementById('detail-copy-btn').textContent = '복사하기';
  document.getElementById('refund-detail-actions-view').style.display = 'flex';
  document.getElementById('refund-detail-actions-edit').style.display = 'none';
  document.getElementById('refund-detail-overlay').style.display = 'flex';
}

function efield(label, id, value, opts) {
  opts = opts || {};
  const val = (value ?? '').toString().replace(/"/g, '&quot;');
  let input;
  if (opts.select) {
    input = `<select id="${id}" class="input">
      ${opts.select.map(o => `<option value="${o}" ${o === value ? 'selected' : ''}>${o || '선택 안 함'}</option>`).join('')}
    </select>`;
  } else if (opts.textarea) {
    input = `<textarea id="${id}" rows="2" class="input" style="resize:vertical;">${val}</textarea>`;
  } else if (opts.date) {
    input = `<input type="date" id="${id}" value="${val}" class="input">`;
  } else {
    input = `<input type="text" id="${id}" value="${val}" class="input">`;
  }
  return `<div class="dl-row">
    <span class="dl-label">${label}</span>
    ${input}
  </div>`;
}

function enterRefundEditMode() {
  const r = refundList.find(x => x.id === currentDetailId);
  if (!r) return;

  const esection = (title, rows) => `
    <div class="dl-section">
      <div class="dl-title">${title}</div>
      <div class="dl-box">
        ${rows.join('')}
      </div>
    </div>`;

  const typeOptions = ['', '이용 불만족', '매장환경', '고객환경'];
  const causeOptions = ['', '오결제','이중결제','품목오등록','세탁불만족','세탁물손상','세탁물지연','수선불만족','장비오류','단순변심','이사','분실','폐점','기타'];

  const content = `
    ${esection('기본 정보', [
      efield('접수일자', 'redit-접수일자', r.접수일자),
      efield('담당자명', 'redit-담당자명', r.담당자명),
      efield('매장명', 'redit-매장명', r.매장명),
      efield('사용기기', 'redit-사용기기', r.사용기기),
      efield('기기번호', 'redit-기기번호', r.기기번호),
      efield('결제수단', 'redit-결제수단', r.결제수단),
      efield('환불방법', 'redit-환불방법', r.환불방법),
      efield('고객번호', 'redit-고객번호', r.고객번호),
      efield('회원여부', 'redit-회원여부', r.회원여부, { select: ['', '회원', '비회원'] }),
    ])}
    ${esection('접수 내용', [
      efield('문의유형', 'redit-문의유형', r.문의유형, { select: typeOptions }),
      efield('상세원인', 'redit-상세원인', r.상세원인, { select: causeOptions }),
      efield('취소사유', 'redit-취소사유', r.취소사유, { textarea: true }),
      efield('이용일시', 'redit-이용일시', r.이용일시),
    ])}
    ${esection('카드 취소 정보', [
      efield('카드사명', 'redit-카드사명', r.카드사명),
      efield('카드번호', 'redit-카드번호', r.카드번호),
      efield('승인번호', 'redit-승인번호', r.승인번호),
      efield('승인일시', 'redit-승인일시', r.승인일시),
      efield('최종취소금액', 'redit-최종취소금액', r.최종취소금액),
    ])}
    ${esection('계좌 환불 정보', [
      efield('은행명', 'redit-은행명', r.은행명),
      efield('계좌번호', 'redit-계좌번호', r.계좌번호),
      efield('예금주', 'redit-예금주', r.예금주),
      efield('최종환불금액', 'redit-최종환불금액', r.최종환불금액),
    ])}
    ${esection('상신 정보', [
      efield('입금예정일', 'redit-상신예정일', r.상신예정일, { date: true }),
    ])}
  `;
  document.getElementById('refund-detail-content').innerHTML = content;
  document.getElementById('refund-detail-template-wrap').style.display = 'none';
  document.getElementById('refund-detail-actions-view').style.display = 'none';
  document.getElementById('refund-detail-actions-edit').style.display = 'flex';
}

function cancelRefundEdit() {
  openRefundDetail(currentDetailId);
}

async function saveRefundEdit() {
  const fields = ['접수일자','담당자명','매장명','사용기기','기기번호','결제수단','환불방법','고객번호','회원여부',
    '문의유형','상세원인','취소사유','이용일시','카드사명','카드번호','승인번호','승인일시','최종취소금액',
    '은행명','계좌번호','예금주','최종환불금액','상신예정일'];
  const updates = {};
  fields.forEach(f => {
    const el = document.getElementById('redit-' + f);
    if (!el) return;
    const v = el.value.trim();
    updates[f] = v === '' ? null : v;
  });

  try {
    await sbFetch(`refund_requests?id=eq.${currentDetailId}`, {
      method: 'PATCH', prefer: 'return=minimal',
      body: JSON.stringify(updates),
    });
    const item = refundList.find(x => x.id === currentDetailId);
    if (item) Object.assign(item, updates);
    renderRefundList();
    openRefundDetail(currentDetailId);
    showToast('수정되었습니다');
  } catch(e) {
    showToast('저장 실패: ' + e.message);
  }
}

function closeRondiCardAlert() {
  document.getElementById('rondi-card-alert-overlay').style.display = 'none';
  document.getElementById('rondi-card-exception-check').checked = false;
  document.getElementById('rondi-card-proceed-btn').disabled = true;
}

function onRondiCardExceptionChange() {
  const checked = document.getElementById('rondi-card-exception-check').checked;
  const btn = document.getElementById('rondi-card-proceed-btn');
  btn.disabled = !checked;
}

async function proceedRondiCardException() {
  closeRondiCardAlert();
  // 절차 확인용 체크박스일 뿐, 본사/점주 분류에는 영향 없음 (론디원+카드는 항상 본사 계좌입금)
  await _openRefundFormCore();
}

function showConfirmModal(title, desc, onConfirm, opts) {
  opts = opts || {};
  document.getElementById('custom-confirm-title').textContent = title;
  document.getElementById('custom-confirm-desc').textContent = desc;
  // tone: 'danger'(삭제, 기본) · 'confirm'(확인) · 'warn'(주의) → 점 색 · 라벨 · 버튼 색
  const tone = opts.tone || (opts.okLabel ? 'confirm' : 'danger');
  const okBtn = document.getElementById('custom-confirm-ok');
  okBtn.textContent = opts.okLabel || '삭제';
  okBtn.className = 'btn btn-lg ' + (tone === 'danger' ? 'btn-danger' : 'btn-primary');
  document.getElementById('custom-confirm-dot').className = 'kdot k-' + tone;
  document.getElementById('custom-confirm-kicker').textContent = { danger: 'DELETE', confirm: 'CONFIRM', warn: 'NOTICE' }[tone];
  okBtn.onclick = () => {
    document.getElementById('custom-confirm-overlay').style.display = 'none';
    onConfirm();
  };
  document.getElementById('custom-confirm-overlay').style.display = 'flex';
}

async function deleteRefundDetail() {
  if (!currentDetailId) return;
  const r = refundList.find(x => x.id === currentDetailId);
  showConfirmModal(
    '접수건 삭제',
    `"${r?.매장명 || ''}" 접수건을 삭제할까요?\n삭제 후 복구가 불가능합니다.`,
    async () => {
      try {
        await sbFetch(`refund_requests?id=eq.${currentDetailId}`, {
          method: 'DELETE', prefer: 'return=minimal',
        });
        document.getElementById('refund-detail-overlay').style.display = 'none';
        refundList = refundList.filter(x => x.id !== currentDetailId);
        currentDetailId = null;
        renderRefundList();
        showToast('접수건이 삭제되었습니다');
      } catch(e) { showToast('삭제 실패: ' + e.message); }
    }
  );
}

function copyDetailTemplate() {
  const text = document.getElementById('refund-detail-template').textContent;
  navigator.clipboard.writeText(text).then(() => {
    const btn = document.getElementById('detail-copy-btn');
    btn.textContent = '✅ 복사됨!';
    setTimeout(() => btn.textContent = '복사하기', 2000);
  });
}

async function toggleShinsin(id, checked) {
  try {
    await sbFetch(`refund_requests?id=eq.${id}`, {
      method: 'PATCH',
      prefer: 'return=minimal',
      body: JSON.stringify({ 처리완료: checked }),
    });
    const item = refundList.find(r => String(r.id) === String(id));
    if (item) item.처리완료 = checked;
    if (checked) justDoneIds.add(String(id)); else justDoneIds.delete(String(id));
    renderRefundList();
    showToast(checked ? '처리 완료로 표시했습니다' : '미완료로 되돌렸습니다');
  } catch(e) {
    renderRefundList();   // 저장 실패 시 체크박스/완료 표시를 원래대로
    showToast('저장 실패: ' + e.message, 'error');
  }
}

const GEMINI_ENC_PASSPHRASE = 'L24RefundKey2024!';

async function decryptGeminiKey(encStr) {
  const [ivHex, encHex] = encStr.split(':');
  const iv = new Uint8Array(ivHex.match(/.{2}/g).map(b => parseInt(b, 16)));
  const enc = new Uint8Array(encHex.match(/.{2}/g).map(b => parseInt(b, 16)));
  const keyMaterial = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(GEMINI_ENC_PASSPHRASE), 'PBKDF2', false, ['deriveKey']
  );
  const cryptoKey = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: new TextEncoder().encode('salt'), iterations: 1, hash: 'SHA-256' },
    keyMaterial, { name: 'AES-CBC', length: 256 }, false, ['decrypt']
  );
  const dec = await crypto.subtle.decrypt({ name: 'AES-CBC', iv }, cryptoKey, enc);
  return new TextDecoder().decode(dec);
}

let cachedGeminiKey = null;
async function getGeminiKey() {
  if (cachedGeminiKey) return cachedGeminiKey;
  try {
    const result = await sbFetch('settings?key=eq.geminiApiKeyEnc&select=value');
    const encVal = result?.[0]?.value;
    if (!encVal) return null;
    cachedGeminiKey = await decryptGeminiKey(encVal);
    return cachedGeminiKey;
  } catch(e) { return null; }
}

function saveGeminiKey() {
  showToast('API 키는 Supabase에 암호화 저장되어 있어요');
}

function loadGeminiKey() {
  const statusEl = document.getElementById('gemini-key-status');
  const inputEl = document.getElementById('gemini-api-key-input');
  if (statusEl) statusEl.textContent = '✓ Supabase에 암호화 저장됨';
  if (inputEl) inputEl.value = '••••••••••••••••••••';
}

async function generateShinsinContent() {
  const geminiKey = await getGeminiKey();
  if (!geminiKey) {
    showToast('Gemini API 키를 불러오지 못했습니다');
    return;
  }
  const payDate = await getNextPaymentDate();
  if (!payDate) {
    showToast('입금일을 먼저 등록해 주세요');
    return;
  }

  const target = refundList.filter(r =>
    !r.처리완료 &&
    (r.환불방법 === '계좌입금' || r.환불방법 === '계좌 입금') && r.상신예정일
  );

  if (!target.length) {
    showToast('상신 대상 접수건이 없습니다');
    return;
  }

  const totalAmt = target.reduce((sum, r) => {
    const amt = parseInt((r.최종환불금액 || '0').toString().replace(/[,원]/g, '')) || 0;
    return sum + amt;
  }, 0);

  // 모달 열기
  const overlay = document.getElementById('shinsin-content-overlay');
  document.getElementById('shinsin-content-subtitle').textContent =
    `입금일 ${payDate} 기준 ${target.length}건 · 총 ${totalAmt.toLocaleString()}원`;
  // 예: 런드리24 고객 환불금(26.12.04)_고객보상_ 67,650원
  document.getElementById('shinsin-title-text').value =
    `런드리24 고객 환불금(${payDate.slice(2).replace(/-/g, '.')})_고객보상_ ${totalAmt.toLocaleString()}원`;
  document.getElementById('shinsin-title-copy-btn').textContent = '제목 복사';
  document.getElementById('shinsin-content-loading').style.display = 'block';
  document.getElementById('shinsin-content-result').style.display = 'none';
  document.getElementById('shinsin-content-error').style.display = 'none';
  overlay.style.display = 'flex';

  // Gemini에 보낼 데이터 정리
  const cases = target.map((r, i) => {
    const store = findStoreByName(r.매장명);
    const isRondi = store?.rondiOne === '론디원';
    const isDirect = store?.type === '직영' || store?.type === '일반/직영';
    return (i+1) + '. 매장: ' + r.매장명 + '(' + (isRondi ? '론디원' : '비론디원') + (isDirect ? '/직영' : '') + '), 기기: ' + r.사용기기 + (r.기기번호 ? ' ' + r.기기번호 : '') + ', 결제수단: ' + r.결제수단 + ', 상세원인: ' + r.상세원인 + ', 취소사유: ' + r.취소사유 + ', 금액: ' + r.최종환불금액 + '원';
  }).join('\n');
  _lastShinsinCasesText = cases;

  // 관리자가 과거에 직접 다듬어 저장한 예시 (few-shot) 불러오기
  const learnedExamples = await getShinsinExamples();
  let exampleBlock = '';
  if (learnedExamples.length) {
    exampleBlock = '\n\n다음은 과거에 관리자가 직접 다듬어 최종 확정한 예시입니다. 그룹을 나누는 기준과 label 문구 스타일을 최대한 이 예시들에 맞춰주세요.\n\n' +
      learnedExamples.map((ex, idx) => `[예시 ${idx + 1} - 접수 목록]\n${ex.cases}\n[예시 ${idx + 1} - 관리자가 확정한 결과]\n${ex.output}`).join('\n\n') +
      '\n\n이제 아래의 실제 접수 목록에 대해 위 예시들의 스타일을 참고하여 답변하세요.\n';
  }

  const promptText = '아래는 런드리24 고객 환불 접수 목록입니다. 각 건을 적절한 크기로 묶어주세요.' + exampleBlock + '\n\n환불 접수 목록:\n' + cases + '\n\n응답 형식 (JSON만, 다른 설명 없이):\n{"groups": [{"label": "사유 설명", "indices": [1, 2]}, {"label": "사유 설명", "indices": [3]}]}\n\n그룹핑 규칙 (반드시 지켜주세요):\n1) 오결제, 이중결제는 반드시 하나로 합쳐서 label: "오결제로 인한 환불"\n2) 세탁물 손상/보상은 label: "세탁물 손상으로 인한 보상 처리 세탁비 환불"\n3) 세탁 불만족은 label: "세탁 불만족으로 인한 환불"\n4) 재케어 오과금은 label: "재케어 오과금으로 인한 환불"\n5) 잔여 론디페이 환불은 사유 무관하게 전부 label: "이사로 인한 론디페이 환불 요청" (반드시 이 label 사용)\n6) 기기 장비 오류(론디페이 아닌 경우)는 label: "장비 오류로 인한 환불"\n7) 품목 오등록은 label: "품목 오등록으로 인한 차액 환불"\n- 직영 매장 건은 label 앞에 "직영매장 " 추가\n- 매장명은 label에 절대 포함하지 말 것\n- 그룹 수는 4~8개\n- 모든 건이 반드시 하나의 그룹에 포함\n- JSON 외 다른 텍스트 절대 금지';

  try {
    const res = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent?key=' + geminiKey,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: promptText }] }],
          generationConfig: { temperature: 0.2, responseMimeType: 'application/json' }
        })
      }
    );
    const data = await res.json();
    if (!res.ok) throw new Error('API 오류 ' + res.status + ': ' + (data.error?.message || JSON.stringify(data)));
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) throw new Error('응답 내용이 비어있습니다: ' + JSON.stringify(data));

    const clean = text.replace(/```json|```/g, '').trim();
    const parsed = JSON.parse(clean);
    const lineArr = parsed.groups.map(g => {
      const items = g.indices.map(idx => target[idx - 1]).filter(Boolean);
      const count = items.length;
      const amt = items.reduce((sum, r) => sum + (parseInt((r.최종환불금액 || '0').toString().replace(/[,원]/g, '')) || 0), 0);
      return '   * ' + g.label + ': ' + count + '건 (' + amt.toLocaleString() + '원)';
    });
    const result = '1. 목적: 런드리24 고객환불금 지급\n2. 금액: ' + totalAmt.toLocaleString() + '원\n3. 환불 상세사유 (총 ' + target.length + '건)\n' + lineArr.join('\n');

    document.getElementById('shinsin-content-text').value = result;
    document.getElementById('shinsin-content-loading').style.display = 'none';
    document.getElementById('shinsin-content-result').style.display = 'block';
    document.getElementById('shinsin-copy-btn').textContent = '복사하기';
  } catch(e) {
    document.getElementById('shinsin-content-loading').style.display = 'none';
    const errEl = document.getElementById('shinsin-content-error');
    errEl.textContent = '생성 실패: ' + e.message;
    errEl.style.display = 'block';
  }
}

function copyShinsinContent() {
  const text = document.getElementById('shinsin-content-text').value;
  navigator.clipboard.writeText(text).then(() => {
    const btn = document.getElementById('shinsin-copy-btn');
    btn.textContent = '복사됨!';
    setTimeout(() => btn.textContent = '복사하기', 2000);
  });
}

function copyShinsinTitle() {
  navigator.clipboard.writeText(document.getElementById('shinsin-title-text').value).then(() => {
    const btn = document.getElementById('shinsin-title-copy-btn');
    btn.textContent = '복사됨!';
    setTimeout(() => btn.textContent = '제목 복사', 2000);
  });
}

// xlsx-js-style is ~700KB and only needed here, so load it on first use instead of on every page load.
let _xlsxLoadPromise = null;
function loadXLSX() {
  if (window.XLSX) return Promise.resolve();
  if (!_xlsxLoadPromise) {
    _xlsxLoadPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/xlsx-js-style@1.2.0/dist/xlsx.bundle.js';
      s.onload = resolve;
      s.onerror = reject;
      document.head.appendChild(s);
    });
  }
  return _xlsxLoadPromise;
}

async function exportRefundExcel() {
  const payDate = await getNextPaymentDate();
  if (!payDate) {
    showToast('입금일을 먼저 등록해 주세요');
    return;
  }
  const target = refundList.filter(r =>
    !r.처리완료 &&
    (r.환불방법 === '계좌입금' || r.환불방법 === '계좌 입금') && r.상신예정일
  );
  if (!target.length) {
    showToast('상신 대상 접수건이 없습니다');
    return;
  }

  const header = ['No','매장명','직영\n유무','고객번호','회원여부','론디원\n여부','환불 요청 항목','문의유형','상세사유','부담주체','은행명','계좌번호','예금주','최종\n환불\n금액','입금일자'];
  const rows = target.map((r, i) => {
    const store = findStoreByName(r.매장명);
    const itemLabel = r.사용기기 + (r.기기번호 ? ' ' + r.기기번호 + '번' : '');
    const owner = (r.환불방법 === '계좌입금' || r.환불방법 === '계좌 입금') ? '본사' : '점주';
    return [
      i + 1,
      r.매장명 || '',
      store?.type || '',
      r.고객번호 || '',
      r.회원여부 || '',
      store?.rondiOne || '',
      itemLabel,
      r.문의유형 || '',
      (r.결제수단 || '') + '결제',
      owner,
      r.은행명 || '',
      r.계좌번호 || '',
      r.예금주 || '',
      parseInt((r.최종환불금액 || '0').toString().replace(/[,원]/g, '')) || 0,
      payDate,
    ];
  });

  // 마지막 줄: 회색 합계 행 (환불 금액 열에 총액)
  const amtColIdx = header.indexOf('최종\n환불\n금액');
  const totalAmt = rows.reduce((s, r) => s + r[amtColIdx], 0);
  const totalRow = header.map(() => '');

  await loadXLSX();
  const ws = XLSX.utils.aoa_to_sheet([header, ...rows, totalRow]);
  const amtCol = XLSX.utils.encode_col(amtColIdx);
  ws[XLSX.utils.encode_cell({ r: rows.length + 1, c: amtColIdx })] =
    { t: 'n', v: totalAmt, f: `SUM(${amtCol}2:${amtCol}${rows.length + 1})` };
  const wb = XLSX.utils.book_new();

  const thinBorder = { style: 'thin', color: { rgb: 'CCCCCC' } };
  const allBorder = { top: thinBorder, bottom: thinBorder, left: thinBorder, right: thinBorder };
  const specialCols = new Set(['직영\n유무','론디원\n여부','부담주체','입금일자']); // 베이지+빨강 헤더
  const ownerColIdx = header.indexOf('부담주체');
  const baseFont = { name: 'Google Sans', sz: 10 };

  const range = XLSX.utils.decode_range(ws['!ref']);
  for (let R = range.s.r; R <= range.e.r; R++) {
    for (let C = range.s.c; C <= range.e.c; C++) {
      const addr = XLSX.utils.encode_cell({ r: R, c: C });
      if (!ws[addr]) ws[addr] = { t: 's', v: '' };
      const isHeader = R === 0;
      const isTotal = R === range.e.r;
      const isOwnerCol = C === ownerColIdx;
      let font, fill;
      if (isTotal) {
        font = { ...baseFont, bold: true, color: { rgb: '1A1D23' } };
        fill = { fgColor: { rgb: 'D9D9D9' } };
      } else if (isHeader) {
        if (specialCols.has(header[C])) {
          font = { ...baseFont, bold: true, color: { rgb: 'FF0000' } };
          fill = { fgColor: { rgb: 'EEECE1' } };
        } else {
          font = { ...baseFont, bold: true, color: { rgb: 'FFFFFF' } };
          fill = { fgColor: { rgb: '31869B' } };
        }
      } else {
        if (isOwnerCol) {
          font = { ...baseFont, color: { rgb: 'FF0000' } };
          fill = { fgColor: { rgb: 'DCE6F1' } };
        } else {
          font = { ...baseFont, color: { rgb: '1A1D23' } };
        }
      }
      ws[addr].s = {
        border: allBorder,
        alignment: { vertical: 'center', horizontal: 'center', wrapText: isHeader },
        font,
        fill,
      };
      if (C === amtColIdx && !isHeader) {
        ws[addr].s.alignment.horizontal = 'right';
        ws[addr].s.numFmt = '#,##0';
      }
    }
  }

  // 컬럼 너비
  ws['!cols'] = header.map(h => ({ wch: Math.max(10, h.length * 1.6) }));

  XLSX.utils.book_append_sheet(wb, ws, '상신리스트');

  const ymd = payDate.replace(/-/g, '').slice(2); // YYMMDD
  const filename = `(런드리24) 현금환불 계좌이체 필요 리스트_${ymd}.xlsx`;
  XLSX.writeFile(wb, filename);
}

// 환불 목록 전체를 구글 스프레드시트에 백업 (중복 검사·이어붙이기는 google-apps-script/refund-backup.gs 가 처리)
// 고객 정보가 외부로 나가므로 이 형식의 구글 Apps Script 주소가 아니면 전송하지 않음
const SHEET_BACKUP_URL_RE = /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec\?token=[^&\s]+$/;

// 관리자에게 웹앱 주소를 받아 settings에 저장. 성공 시 주소 반환
async function askSheetBackupUrl(reason) {
  const url = (prompt(`${reason ? reason + '\n\n' : ''}Apps Script 웹앱 주소를 붙여넣으세요\n형식: https://script.google.com/macros/s/.../exec?token=비밀값`) || '').trim();
  if (!url) return null;
  if (!SHEET_BACKUP_URL_RE.test(url)) {
    showToast('주소 형식이 올바르지 않습니다. exec 뒤에 ?token=비밀값 을 붙여주세요', 'error', 5000);
    return null;
  }
  try {
    await sbFetch('settings?key=eq.sheetBackupUrl', { method: 'DELETE', prefer: 'return=minimal' });
    await sbFetch('settings', {
      method: 'POST', prefer: 'return=minimal',
      body: JSON.stringify({ key: 'sheetBackupUrl', value: url, updated_at: new Date().toISOString() }),
    });
  } catch (e) { showToast('주소 저장 실패: ' + e.message, 'error'); return null; }
  return url;
}

async function backupRefundsToSheet() {
  const btn = document.getElementById('sheet-backup-btn');
  let url = null;
  try { url = (await sbFetch('settings?key=eq.sheetBackupUrl&select=value'))?.[0]?.value; } catch (e) {}
  if (!url || !SHEET_BACKUP_URL_RE.test(url)) {
    if (!isAdmin) { showToast('백업 스프레드시트가 연결되지 않았습니다. 관리자에게 요청해주세요', 'error'); return false; }
    url = await askSheetBackupUrl(url ? '저장된 백업 주소 형식이 올바르지 않아 다시 입력받습니다.' : '');
    if (!url) return false;
  }

  btn.disabled = true;
  btn.textContent = '백업 중...';
  let failed = null;
  try {
    const rows = await sbFetch('refund_requests?select=*&order=created_at.asc');
    // text/plain 본문이라 CORS 사전요청 없이 Apps Script로 전송됨
    const res = await fetch(url, { method: 'POST', body: JSON.stringify({ rows }) });
    const out = await res.json();
    if (!out.ok) throw new Error(out.error === 'unauthorized' ? '토큰이 일치하지 않습니다' : out.error);
    showToast(`백업 완료 · 새로 ${out.added}건 추가${out.skipped ? `, 중복 ${out.skipped}건 제외` : ''}`, 'success', 4000);
    // 삭제 전 백업 여부 확인용 (팀 공용 기록)
    try {
      await sbFetch('settings?key=eq.sheetBackupLastAt', { method: 'DELETE', prefer: 'return=minimal' });
      await sbFetch('settings', { method: 'POST', prefer: 'return=minimal', body: JSON.stringify({ key: 'sheetBackupLastAt', value: new Date().toISOString(), updated_at: new Date().toISOString() }) });
    } catch (e) { /* 기록 실패해도 백업 자체는 성공 */ }
  } catch (e) {
    failed = e.message === 'Failed to fetch' ? '웹앱에 연결하지 못했습니다 (주소 확인 필요)' : e.message;
    showToast('백업 실패: ' + failed, 'error', 5000);
  } finally {
    btn.disabled = false;
    btn.textContent = '스프레드시트 백업';
  }
  // 주소/토큰 문제일 수 있으니 관리자에게 재입력 기회 제공
  if (failed && isAdmin && confirm(`백업 실패: ${failed}\n\n백업 주소를 다시 입력할까요?`)) {
    if (await askSheetBackupUrl()) return backupRefundsToSheet();
  }
  return !failed;
}

const BACKUP_FRESH_MINUTES = 30; // 삭제 직전 백업으로 인정하는 시간

async function deleteOldRefunds() {
  let lastAt = null;
  try { lastAt = (await sbFetch('settings?key=eq.sheetBackupLastAt&select=value'))?.[0]?.value; } catch (e) {}
  const minutesAgo = lastAt ? (Date.now() - new Date(lastAt).getTime()) / 60000 : Infinity;
  if (!(minutesAgo <= BACKUP_FRESH_MINUTES)) {
    const lastLabel = lastAt ? new Date(lastAt).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '없음';
    showConfirmModal(
      '삭제 전에 백업해주세요',
      `최근 ${BACKUP_FRESH_MINUTES}분 안에 스프레드시트 백업 기록이 없습니다.\n마지막 백업: ${lastLabel}\n\n백업이 끝나면 삭제 확인으로 넘어갑니다.`,
      async () => { if (await backupRefundsToSheet()) confirmDeleteOldRefunds(); },
      { okLabel: '지금 백업하기', tone: 'warn' }
    );
    return;
  }
  confirmDeleteOldRefunds();
}

function confirmDeleteOldRefunds() {
  showConfirmModal(
    '6개월 이상 데이터 삭제',
    '6개월 이상 된 환불 접수 건을 삭제할까요?\n삭제 후 복구가 불가능합니다.',
    async () => {
      try {
        const sixMonthsAgo = new Date();
        sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
        await sbFetch(`refund_requests?created_at=lt.${sixMonthsAgo.toISOString()}`, {
          method: 'DELETE', prefer: 'return=minimal',
        });
        showToast(' 6개월 이상 데이터가 삭제되었습니다');
        loadRefundList();
      } catch(e) { showToast('삭제 실패: ' + e.message); }
    }
  );
}

// 환불 접수 버튼 표시 (rfShowResult에서 호출)
function showRefundApplyBtn() {
  const wrap = document.getElementById('rf-apply-wrap');
  const notice = document.getElementById('rf-apply-notice');
  const devLabel = rfDevice === '잔여론디페이' ? '잔여 론디페이' : rfDevice;
  const payLabel = rfPayment ? ' · ' + rfPayment : '';
  notice.textContent = `현재 입력된 매장(${rfSelected?.name}) 및 선택된 내용(${devLabel}${payLabel})을 기준으로 환불됩니다.`;
  wrap.style.display = 'block';

  const showPartial = !rfIsRondi(rfSelected) && rfDevice !== '잔여론디페이';
  document.getElementById('rf-partial-btn').style.display = showPartial ? 'block' : 'none';
}

/**
 * Attendance App Admin — Bank Statement & Payment Screenshot Cross-Check Engine
 * - Parses PDF / CSV bank statements (UBL multi-line, Meezan, Alfalah, HBL, etc.)
 * - Cross-checks Bank DEBITS against Attendance App Employee Bills (exact & multi-bill combinations)
 * - Cross-checks Bank CREDITS against Complaint App PaymentReceived records via signed HMAC API
 */

const integration = require('./integration-client');

const MONTHS = {
  jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
  jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
};

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function parseAmount(val) {
  if (typeof val === 'number') return isNaN(val) ? 0 : round2(Math.abs(val));
  const cleaned = String(val || '').replace(/[^0-9.\-]/g, '');
  const n = parseFloat(cleaned);
  return isNaN(n) ? 0 : round2(Math.abs(n));
}

function normalizeDateYMD(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  // YYYY-MM-DD
  let m = s.match(/^(\d{4})[\/\-\.](\d{1,2})[\/\-\.](\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  // DD-MMM-YYYY or DD MMM YYYY
  m = s.match(/^(\d{1,2})[\-\/\.\s]([A-Za-z]{3})[a-z]*[\-\/\.\s](\d{2,4})/i);
  if (m) {
    const mon = MONTHS[m[2].toLowerCase()];
    if (mon) {
      const yr = m[3].length === 2 ? `20${m[3]}` : m[3];
      return `${yr}-${mon}-${m[1].padStart(2, '0')}`;
    }
  }
  // DD/MM/YYYY or DD-MM-YYYY
  m = s.match(/^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{2,4})/);
  if (m) {
    const yr = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${yr}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  const d = new Date(s);
  if (!isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  return '';
}

function daysDiff(ymd1, ymd2) {
  if (!ymd1 || !ymd2) return 999;
  const t1 = Date.parse(`${ymd1}T00:00:00Z`);
  const t2 = Date.parse(`${ymd2}T00:00:00Z`);
  if (isNaN(t1) || isNaN(t2)) return 999;
  return Math.round(Math.abs(t1 - t2) / 86400000);
}

function parsePDFText(fullText) {
  const rawLines = String(fullText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const dateStartRegex = /^(\d{1,2}[\-\/\.\s](?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[\-\/\.\s]\d{2,4}|\d{1,2}[\/\-\.]\d{1,2}[\/\-\.]\d{2,4}|\d{4}[\/\-\.]\d{1,2}[\/\-\.]\d{1,2})\b/i;

  const entries = [];
  for (const line of rawLines) {
    if (/^page\s+\d+\s+of\s+\d+/i.test(line) || /^--\s*\d+\s+of\s+\d+\s*--$/i.test(line)) continue;
    if (/^printed\s+on\s+\d{1,2}\s+[a-z]+\s+\d{4}/i.test(line)) continue;
    if (/^(date|tran\s*date|posting\s*date)\s+.*(debit|withdrawal|balance)/i.test(line)) continue;
    if (/^account\s+number\s*:/i.test(line)) continue;

    const m = line.match(dateStartRegex);
    if (m) {
      entries.push({ dateStr: m[1].trim(), firstLineRest: line.slice(m[0].length).trim(), extraLines: [] });
    } else if (entries.length > 0 && entries[entries.length - 1].extraLines.length < 10) {
      if (!/^(total|statement\s+summary|closing\s+balance|disclaimer|this\s+is\s+a\s+computer|summary\s+of)/i.test(line)) {
        entries[entries.length - 1].extraLines.push(line);
      }
    }
  }

  let prevBalance = null;
  const transactions = [];
  const threeColEnd = /\s+([\d,]+(?:\.\d{1,2})?)\s+([\d,]+(?:\.\d{1,2})?)\s+([\d,]+(?:\.\d{1,2})?)(?:\s*(?:CR|DR))?$/i;
  const twoColEnd = /\s+([\d,]+(?:\.\d{1,2})?)\s+([\d,]+(?:\.\d{1,2})?)(?:\s*(?:CR|DR))?$/i;

  for (const entry of entries) {
    const firstRest = entry.firstLineRest;
    const cleanFull = `${firstRest} ${entry.extraLines.join(' ')}`
      .replace(/Printed\s+on\s+\d{1,2}\s+[A-Za-z]+\s+\d{4}[\s\S]*?(?:Page\s+\d+\s+of\s+\d+|$)/gi, ' ')
      .replace(/Account\s+Number:\s*[\d\-]+\s+\d{2}-[A-Za-z]{3}-\d{4}\s*-\s*\d{2}-[A-Za-z]{3}-\d{4}\s*Page\s+\d+\s+of\s+\d+/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (/opening\s*balance|brought\s*forward|b\/f/i.test(firstRest)) {
      const nums = cleanFull.match(/[\d,]+(?:\.\d{1,2})?/g);
      if (nums && nums.length > 0) prevBalance = parseAmount(nums[nums.length - 1]);
      continue;
    }
    if (/closing\s*balance|carried\s*forward/i.test(firstRest)) continue;

    let desc = cleanFull;
    let debit = 0;
    let credit = 0;
    let balance = null;

    const m3First = firstRest.match(threeColEnd);
    const m3Full = !m3First ? cleanFull.match(threeColEnd) : null;
    const m3 = m3First || m3Full;
    if (m3) {
      debit = parseAmount(m3[1]);
      credit = parseAmount(m3[2]);
      balance = parseAmount(m3[3]);
      desc = m3First
        ? `${firstRest.slice(0, m3First.index).trim()} ${entry.extraLines.join(' ')}`.replace(/\s+/g, ' ').trim()
        : cleanFull.slice(0, m3Full.index).trim();
    } else {
      const m2First = firstRest.match(twoColEnd);
      const m2Full = !m2First ? cleanFull.match(twoColEnd) : null;
      const m2 = m2First || m2Full;
      if (m2) {
        const amt = parseAmount(m2[1]);
        balance = parseAmount(m2[2]);
        desc = m2First
          ? `${firstRest.slice(0, m2First.index).trim()} ${entry.extraLines.join(' ')}`.replace(/\s+/g, ' ').trim()
          : cleanFull.slice(0, m2Full.index).trim();
        if (prevBalance !== null && Math.abs(prevBalance - amt - balance) < 1.0) debit = amt;
        else if (prevBalance !== null && Math.abs(prevBalance + amt - balance) < 1.0) credit = amt;
        else if (/DR|DEBIT|FT TO|ATM|WITHDRAWAL|CHARGES|POS SALE/i.test(cleanFull)) debit = amt;
        else credit = amt;
      }
    }

    if (balance !== null) prevBalance = balance;
    const date = normalizeDateYMD(entry.dateStr);
    if (date && (debit > 0 || credit > 0)) {
      transactions.push({ date, description: desc || 'Bank Entry', debit, credit, balance });
    }
  }
  return transactions;
}

function parseCSVText(text) {
  const lines = String(text || '').split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return [];
  const parseLine = (line) => {
    const out = [];
    let cur = '';
    let inQ = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') inQ = !inQ;
      else if (ch === ',' && !inQ) { out.push(cur.trim()); cur = ''; }
      else cur += ch;
    }
    out.push(cur.trim());
    return out;
  };
  const headers = parseLine(lines[0]).map((h) => h.toLowerCase());
  const iDate = headers.findIndex((h) => h.includes('date'));
  const iDesc = headers.findIndex((h) => h.includes('desc') || h.includes('narr') || h.includes('partic') || h.includes('detail'));
  const iDeb = headers.findIndex((h) => h.includes('debit') || h.includes('withdraw') || h.includes('dr'));
  const iCred = headers.findIndex((h) => h.includes('credit') || h.includes('deposit') || h.includes('cr'));
  const iAmt = headers.findIndex((h) => h.includes('amount'));

  const txs = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = parseLine(lines[i]);
    const date = normalizeDateYMD(cols[iDate >= 0 ? iDate : 0]);
    if (!date) continue;
    const description = cols[iDesc >= 0 ? iDesc : 1] || 'Bank Statement Entry';
    let debit = iDeb >= 0 ? parseAmount(cols[iDeb]) : 0;
    let credit = iCred >= 0 ? parseAmount(cols[iCred]) : 0;
    if (debit === 0 && credit === 0 && iAmt >= 0) {
      const raw = String(cols[iAmt] || '');
      const a = parseAmount(raw);
      if (raw.includes('-') || /dr|debit/i.test(description)) debit = a;
      else credit = a;
    }
    if (debit > 0 || credit > 0) txs.push({ date, description, debit, credit, balance: null });
  }
  return txs;
}

/**
 * Subset-sum finder (up to 4 bills summing to targetAmount within Rs. 1 tolerance).
 */
function findSubsetMatch(candidates, targetAmount, maxItems = 4) {
  const target = round2(targetAmount);
  // 1. Exact single match first
  const exact = candidates.find((c) => Math.abs(c.amount - target) < 0.05);
  if (exact) return [exact];

  // 2. Multi-item combination (up to maxItems)
  const pool = candidates.filter((c) => c.amount > 0 && c.amount < target).slice(0, 22);
  let found = null;
  function dfs(startIdx, chosen, sum) {
    if (found) return;
    if (Math.abs(sum - target) < 0.05 && chosen.length >= 2) {
      found = [...chosen];
      return;
    }
    if (chosen.length >= maxItems || sum > target + 0.05) return;
    for (let i = startIdx; i < pool.length; i++) {
      chosen.push(pool[i]);
      dfs(i + 1, chosen, round2(sum + pool[i].amount));
      chosen.pop();
      if (found) return;
    }
  }
  dfs(0, [], 0);
  return found;
}

async function fetchComplaintPaymentsFromAccounts(startDate, endDate) {
  const cfg = integration.getIntegrationConfig();
  if (!cfg.isConfigured) {
    return { ok: false, payments: [], warning: 'Accounts App integration not configured.' };
  }
  const qs = new URLSearchParams();
  if (startDate) qs.set('startDate', startDate);
  if (endDate) qs.set('endDate', endDate);
  const pathAndQuery = `/api/integration/payments${qs.toString() ? `?${qs.toString()}` : ''}`;
  const url = `${cfg.accountsBaseUrl}${pathAndQuery}`;

  try {
    const headers = integration.createSignedOutboundHeaders({
      method: 'GET',
      path: url,
      body: '',
      apiKey: cfg.apiKey,
      secret: cfg.secret,
    });
    const fetchFn = globalThis.fetch || require('node-fetch');
    const resp = await fetchFn(url, { method: 'GET', headers });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data || !data.success) {
      return { ok: false, payments: [], warning: data?.error || `Accounts App returned HTTP ${resp.status}` };
    }
    return { ok: true, payments: Array.isArray(data.payments) ? data.payments : [], warning: null };
  } catch (err) {
    return { ok: false, payments: [], warning: err.message || 'Unable to reach Accounts App' };
  }
}

async function runStatementCrossCheck({ mode, fileName, fileBase64, entries, dateToleranceDays = 2, allBills = [] }) {
  const tol = Math.max(0, Math.min(30, Number(dateToleranceDays) || 0));
  let transactions = [];

  if (mode === 'SCREENSHOT') {
    const list = Array.isArray(entries) ? entries : [];
    for (const e of list) {
      const date = normalizeDateYMD(e.date);
      const amt = parseAmount(e.amount);
      if (!date || amt <= 0) continue;
      const isCredit = String(e.txType || 'DEBIT').toUpperCase() === 'CREDIT';
      transactions.push({
        date,
        description: String(e.description || (isCredit ? 'Payment Received Screenshot' : 'Payment Screenshot')).trim(),
        debit: isCredit ? 0 : amt,
        credit: isCredit ? amt : 0,
        balance: null,
      });
    }
  } else {
    if (!fileBase64) throw new Error('Bank statement file data is required.');
    const rawB64 = String(fileBase64).includes(',') ? String(fileBase64).split(',')[1] : String(fileBase64);
    const buffer = Buffer.from(rawB64, 'base64');
    const ext = String(fileName || '').split('.').pop().toLowerCase();

    if (ext === 'pdf') {
      const pdfParse = require('pdf-parse');
      const parsedPdf = await pdfParse(buffer);
      transactions = parsePDFText(parsedPdf.text || '');
    } else {
      transactions = parseCSVText(buffer.toString('utf8'));
    }
  }

  if (transactions.length === 0) {
    throw new Error('0 transactions extracted. Please upload a text-based PDF/CSV statement or use Screenshot Cross-Check.');
  }

  // Date window of checked transactions
  const allDates = transactions.map((t) => t.date).filter(Boolean).sort();
  const minDate = allDates[0];
  const maxDate = allDates[allDates.length - 1];

  // Expand query window for Complaint App payments by ±tol days
  const padStart = new Date(Date.parse(`${minDate}T00:00:00Z`) - tol * 86400000).toISOString().slice(0, 10);
  const padEnd = new Date(Date.parse(`${maxDate}T00:00:00Z`) + tol * 86400000).toISOString().slice(0, 10);

  // Normalize Attendance App bills
  const normalizedBills = (allBills || []).map((b) => ({
    id: String(b.id),
    billNumber: b.billNumber || b.id,
    date: normalizeDateYMD(b.billDate || b.date || b.createdAt),
    employeeName: b.employeeName || 'Employee',
    siteName: b.siteName || 'General Site',
    amount: round2(b.totalClaimedAmount ?? b.claimedAmount ?? b.totalVerifiedAmount ?? 0),
    status: b.status || 'SUBMITTED',
  })).filter((b) => b.amount > 0);

  const usedBillIds = new Set();
  const adjustedBillMap = {};
  const debitResults = [];

  const debits = transactions.filter((t) => t.debit > 0);
  const credits = transactions.filter((t) => t.credit > 0);

  // 1. Cross-check Bank DEBITS against Attendance App Bills
  for (let i = 0; i < debits.length; i++) {
    const tx = debits[i];
    const pool = normalizedBills
      .filter((b) => !usedBillIds.has(b.id) && daysDiff(tx.date, b.date) <= tol)
      .sort((a, b) => daysDiff(tx.date, a.date) - daysDiff(tx.date, b.date));

    const matched = findSubsetMatch(pool, tx.debit, 4);
    if (matched && matched.length > 0) {
      matched.forEach((b) => {
        usedBillIds.add(b.id);
        adjustedBillMap[b.id] = {
          status: 'ADJUSTED',
          txDate: tx.date,
          txAmount: tx.debit,
          txDescription: tx.description,
          matchedCount: matched.length,
        };
      });
      debitResults.push({
        index: i + 1,
        date: tx.date,
        amount: tx.debit,
        description: tx.description,
        status: 'ADJUSTED',
        matchedBills: matched,
        reason:
          matched.length === 1
            ? `Adjusted against ${matched[0].billNumber} (${matched[0].employeeName} — Rs. ${matched[0].amount.toLocaleString()})`
            : `Adjusted against ${matched.length} bills (${matched.map((m) => m.billNumber).join(' + ')}) = Rs. ${tx.debit.toLocaleString()}`,
      });
    } else {
      debitResults.push({
        index: i + 1,
        date: tx.date,
        amount: tx.debit,
        description: tx.description,
        status: 'NOT_ADJUSTED',
        matchedBills: [],
        reason: `No Attendance bill(s) found within ±${tol}d matching Rs. ${tx.debit.toLocaleString()}`,
      });
    }
  }

  // Mark bills inside the checked date window that did NOT match any debit as NOT_ADJUSTED (Red)
  const unadjustedBillIds = normalizedBills
    .filter((b) => !usedBillIds.has(b.id) && b.date >= padStart && b.date <= padEnd)
    .map((b) => b.id);

  // 2. Cross-check Bank CREDITS against Complaint App Payment Received
  let complaintPayments = [];
  let complaintSyncWarning = null;
  if (credits.length > 0) {
    const cpRes = await fetchComplaintPaymentsFromAccounts(padStart, padEnd);
    complaintPayments = cpRes.payments || [];
    complaintSyncWarning = cpRes.warning || null;
  }

  const usedPaymentIds = new Set();
  const creditResults = [];
  for (let i = 0; i < credits.length; i++) {
    const tx = credits[i];
    const pool = complaintPayments
      .filter((p) => !usedPaymentIds.has(p.id) && daysDiff(tx.date, p.date) <= tol)
      .sort((a, b) => daysDiff(tx.date, a.date) - daysDiff(tx.date, b.date));

    const matched = findSubsetMatch(pool, tx.credit, 4);
    if (matched && matched.length > 0) {
      matched.forEach((p) => usedPaymentIds.add(p.id));
      creditResults.push({
        index: i + 1,
        date: tx.date,
        amount: tx.credit,
        description: tx.description,
        status: 'ADJUSTED',
        matchedPayments: matched,
        reason:
          matched.length === 1
            ? `Adjusted against Complaint Payment #${matched[0].id} (${matched[0].clientName} - ${matched[0].branchName}, by ${matched[0].loggedBy})`
            : `Adjusted against ${matched.length} Complaint Payments (${matched.map((m) => `#${m.id}`).join(' + ')}) = Rs. ${tx.credit.toLocaleString()}`,
      });
    } else {
      creditResults.push({
        index: i + 1,
        date: tx.date,
        amount: tx.credit,
        description: tx.description,
        status: 'NOT_ADJUSTED',
        matchedPayments: [],
        reason: complaintSyncWarning
          ? `Could not verify Complaint App payments (${complaintSyncWarning})`
          : `No Complaint App Payment Received found within ±${tol}d matching Rs. ${tx.credit.toLocaleString()}`,
      });
    }
  }

  const adjustedDebits = debitResults.filter((r) => r.status === 'ADJUSTED');
  const unadjustedDebits = debitResults.filter((r) => r.status === 'NOT_ADJUSTED');
  const adjustedCredits = creditResults.filter((r) => r.status === 'ADJUSTED');
  const unadjustedCredits = creditResults.filter((r) => r.status === 'NOT_ADJUSTED');

  return {
    period: `${minDate} to ${maxDate}`,
    dateToleranceDays: tol,
    totalTransactions: transactions.length,
    summary: {
      debitCount: debits.length,
      totalDebitAmount: round2(debits.reduce((s, d) => s + d.debit, 0)),
      adjustedDebitCount: adjustedDebits.length,
      adjustedDebitAmount: round2(adjustedDebits.reduce((s, d) => s + d.amount, 0)),
      unadjustedDebitCount: unadjustedDebits.length,
      unadjustedDebitAmount: round2(unadjustedDebits.reduce((s, d) => s + d.amount, 0)),
      creditCount: credits.length,
      totalCreditAmount: round2(credits.reduce((s, c) => s + c.credit, 0)),
      adjustedCreditCount: adjustedCredits.length,
      adjustedCreditAmount: round2(adjustedCredits.reduce((s, c) => s + c.amount, 0)),
      unadjustedCreditCount: unadjustedCredits.length,
      unadjustedCreditAmount: round2(unadjustedCredits.reduce((s, c) => s + c.amount, 0)),
      adjustedBillsCount: Object.keys(adjustedBillMap).length,
      unadjustedBillsInPeriodCount: unadjustedBillIds.length,
      complaintPaymentsChecked: complaintPayments.length,
      complaintSyncWarning,
    },
    debitResults,
    creditResults,
    adjustedBillMap,
    unadjustedBillIds,
  };
}

module.exports = { runStatementCrossCheck };

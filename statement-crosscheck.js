/**
 * Attendance App Admin — Bank Statement & Payment Screenshot Cross-Check Engine
 * - Parses PDF / CSV / XLSX-CSV bank statements (UBL multi-line, Bank Alfalah, Meezan, HBL, MCB, Allied, etc.)
 * - Cross-checks Bank DEBITS (Money Out / Paid) against Attendance App Bill Management
 *   with exact Employee, Site, Category, Ticket #, Approved/Claimed amount & multi-bill subset matching
 * - Cross-checks Bank CREDITS (Money In / Received) against Complaint App PaymentReceived records
 *   via signed HMAC API with exact Client, Branch, Ticket #, Complaint Subject, Work Nature & tax-net matching
 * - Produces completely separated, structured Debit & Credit settlement breakdowns for UI tabs & Excel/PDF downloads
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

function normalizeText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Checks whether a name or reference matches a bank narration (including spaceless UBL/IBFT strings).
 */
function checkTokenAffinity(needle, haystack) {
  const nNorm = normalizeText(needle);
  const hNorm = normalizeText(haystack);
  if (!nNorm || !hNorm || nNorm.length < 2) return 0;

  if (hNorm.includes(nNorm)) return 40;
  const nCompact = nNorm.replace(/\s+/g, '');
  const hCompact = hNorm.replace(/\s+/g, '');
  if (nCompact.length >= 4 && hCompact.includes(nCompact)) return 35;

  const tokens = nNorm.split(' ').filter((t) => t.length >= 3 && !['bank', 'limited', 'branch', 'general', 'site', 'client', 'employee', 'other', 'expenses'].includes(t));
  if (tokens.length >= 2) {
    const hits = tokens.filter((t) => hNorm.includes(t) || hCompact.includes(t)).length;
    if (hits >= 2) return 28;
    if (hits === 1) return 10;
  } else if (tokens.length === 1) {
    if (hNorm.includes(tokens[0]) || (tokens[0].length >= 4 && hCompact.includes(tokens[0]))) return 18;
  }
  return 0;
}

function resolveBillCategory(b) {
  const rawCat = String(b.billCategory || '').toUpperCase().trim();
  if (rawCat === 'OTHER_EXPENSES') return 'OTHER_EXPENSES';
  if (rawCat === 'SITE') return 'SITE';
  const desc = String(b.description || '').toUpperCase();
  const site = String(b.siteName || '').toLowerCase().trim();
  if (desc.includes('[OTHER_EXPENSES]') || site.startsWith('other expenses')) return 'OTHER_EXPENSES';
  return 'SITE';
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
    } else if (entries.length > 0 && entries[entries.length - 1].extraLines.length < 12) {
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
      const col1 = parseAmount(m3[1]);
      const col2 = parseAmount(m3[2]);
      balance = parseAmount(m3[3]);
      desc = m3First
        ? `${firstRest.slice(0, m3First.index).trim()} ${entry.extraLines.join(' ')}`.replace(/\s+/g, ' ').trim()
        : cleanFull.slice(0, m3Full.index).trim();

      // Default assumption: col1 = Debit (Money Out), col2 = Credit (Money In)
      debit = col1;
      credit = col2;

      // Auto-verify against running balance so statements with reversed (Credit | Debit | Balance) columns stay accurate
      if (prevBalance !== null) {
        if (col1 > 0 && col2 === 0 && Math.abs(prevBalance + col1 - balance) < 1.0 && Math.abs(prevBalance - col1 - balance) >= 1.0) {
          credit = col1;
          debit = 0;
        } else if (col2 > 0 && col1 === 0 && Math.abs(prevBalance - col2 - balance) < 1.0 && Math.abs(prevBalance + col2 - balance) >= 1.0) {
          debit = col2;
          credit = 0;
        }
      }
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
        else if (/\bCR\b|CREDIT|DEPOSIT|RECEIVED|SALARY CR|FUND\s*TRANSFER\s*CR/i.test(cleanFull) && !/\bDR\b|FT\s+TO|IBFT\s+FROM/i.test(cleanFull)) credit = amt;
        else if (/\bDR\b|DEBIT|FT\s+TO|IBFT|ATM|WITHDRAWAL|CHARGES|POS\s+SALE|FED\s+ON|WHT|TAX/i.test(cleanFull)) debit = amt;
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
  const cleanedText = String(text || '').replace(/^\uFEFF/, '');
  const lines = cleanedText.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return [];

  const parseLine = (line) => {
    const out = [];
    let cur = '';
    let inQ = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQ && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQ = !inQ;
        }
      } else if (ch === ',' && !inQ) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  // Auto-locate the actual header row even when bank exports include 1-10 title/account metadata rows on top
  let headerRowIdx = 0;
  let headers = [];
  for (let i = 0; i < Math.min(lines.length, 15); i++) {
    const cols = parseLine(lines[i]).map((h) => h.toLowerCase());
    const hasDate = cols.some((h) => h.includes('date'));
    const hasMoney = cols.some((h) =>
      h.includes('debit') || h.includes('credit') || h.includes('withdraw') ||
      h.includes('deposit') || h.includes('amount') || h === 'dr' || h === 'cr'
    );
    if (hasDate && hasMoney) {
      headerRowIdx = i;
      headers = cols;
      break;
    }
  }
  if (!headers.length) {
    headers = parseLine(lines[0]).map((h) => h.toLowerCase());
  }

  const iDate = headers.findIndex((h) => h.includes('date'));
  const iDesc = headers.findIndex((h) => h.includes('desc') || h.includes('narr') || h.includes('partic') || h.includes('detail') || h.includes('remark'));
  const iDeb = headers.findIndex((h) => h.includes('debit') || h.includes('withdraw') || h === 'dr' || h.includes('paid out') || h.includes('money out'));
  const iCred = headers.findIndex((h) => h.includes('credit') || h.includes('deposit') || h === 'cr' || h.includes('paid in') || h.includes('money in'));
  const iAmt = headers.findIndex((h) => h.includes('amount'));
  const iType = headers.findIndex((h) => h === 'type' || h.includes('dr/cr') || h.includes('tx type') || h.includes('d/c'));
  const iBal = headers.findIndex((h) => h.includes('balance'));

  const txs = [];
  for (let i = headerRowIdx + 1; i < lines.length; i++) {
    const cols = parseLine(lines[i]);
    const date = normalizeDateYMD(cols[iDate >= 0 ? iDate : 0]);
    if (!date) continue;
    const description = (cols[iDesc >= 0 ? iDesc : 1] || 'Bank Statement Entry').trim();
    if (/opening\s*balance|closing\s*balance|brought\s*forward|carried\s*forward/i.test(description)) continue;

    let debit = iDeb >= 0 ? parseAmount(cols[iDeb]) : 0;
    let credit = iCred >= 0 ? parseAmount(cols[iCred]) : 0;
    if (debit === 0 && credit === 0 && iAmt >= 0) {
      const raw = String(cols[iAmt] || '');
      const a = parseAmount(raw);
      const typeStr = iType >= 0 ? String(cols[iType] || '').toUpperCase() : '';
      if (typeStr.includes('DR') || typeStr.includes('DEBIT') || typeStr.includes('OUT')) debit = a;
      else if (typeStr.includes('CR') || typeStr.includes('CREDIT') || typeStr.includes('IN')) credit = a;
      else if (raw.includes('-') || raw.startsWith('(') || /\bdr\b|debit|ft\s+to|withdrawal/i.test(description)) debit = a;
      else credit = a;
    }
    const balance = iBal >= 0 && cols[iBal] ? parseAmount(cols[iBal]) : null;
    if (debit > 0 || credit > 0) txs.push({ date, description, debit, credit, balance });
  }
  return txs;
}

/**
 * Subset-sum finder (exact single match first, then up to maxItems summing to targetAmount within Rs. 0.05).
 * Candidates are assumed to already be sorted by affinity score DESC, then date proximity ASC.
 */
function findSubsetMatch(candidates, targetAmount, maxItems = 4, getCandidateAmount = (c) => c.amount) {
  const target = round2(targetAmount);
  if (target <= 0) return null;

  // 1. Exact single match first (respects affinity-sorted priority!)
  const exact = candidates.find((c) => Math.abs(round2(getCandidateAmount(c)) - target) < 0.05);
  if (exact) return [exact];

  // 2. Multi-item combination (up to maxItems)
  const pool = candidates
    .filter((c) => {
      const a = round2(getCandidateAmount(c));
      return a > 0 && a < target;
    })
    .slice(0, 24);

  let found = null;
  function dfs(startIdx, chosen, sum) {
    if (found) return;
    if (Math.abs(sum - target) < 0.05 && chosen.length >= 2) {
      found = [...chosen];
      return;
    }
    if (chosen.length >= maxItems || sum > target + 0.05) return;
    for (let i = startIdx; i < pool.length; i++) {
      const amt = round2(getCandidateAmount(pool[i]));
      chosen.push(pool[i]);
      dfs(i + 1, chosen, round2(sum + amt));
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
    return {
      ok: false,
      payments: [],
      warning: 'Complaint/Accounts App integration credentials (ACCOUNTS_APP_BASE_URL / API Key / Secret) are not configured.',
    };
  }
  const qs = new URLSearchParams();
  if (startDate) qs.set('startDate', startDate);
  if (endDate) qs.set('endDate', endDate);
  const pathAndQuery = `/api/integration/payments${qs.toString() ? `?${qs.toString()}` : ''}`;
  const url = `${cfg.accountsBaseUrl}${pathAndQuery}`;

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), Math.max(cfg.timeoutMs || 8000, 15000)) : null;

  try {
    const headers = integration.createSignedHeaders({
      method: 'GET',
      path: pathAndQuery,
      body: '',
      apiKey: cfg.apiKey,
      secret: cfg.secret,
    });
    const fetchFn = globalThis.fetch;
    if (typeof fetchFn !== 'function') {
      return { ok: false, payments: [], warning: 'Fetch API unavailable in runtime.' };
    }
    const resp = await fetchFn(url, {
      method: 'GET',
      headers,
      signal: controller ? controller.signal : undefined,
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data || !data.success) {
      return {
        ok: false,
        payments: [],
        warning: data?.error || `Complaint App returned HTTP ${resp.status}`,
      };
    }
    return {
      ok: true,
      payments: Array.isArray(data.payments) ? data.payments : [],
      warning: null,
    };
  } catch (err) {
    const msg = err?.name === 'AbortError'
      ? 'Complaint App request timed out'
      : (err?.message || 'Unable to reach Complaint App');
    return { ok: false, payments: [], warning: msg };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function scoreBillAffinity(bill, txDescription) {
  let score = 0;
  score += checkTokenAffinity(bill.employeeName, txDescription) * 1.5;
  score += checkTokenAffinity(bill.siteName, txDescription);
  score += checkTokenAffinity(bill.clientName, txDescription) * 0.7;
  if (bill.billNumber && String(txDescription || '').toLowerCase().includes(String(bill.billNumber).toLowerCase())) {
    score += 50;
  }
  if (bill.ticketSerialNo && String(bill.ticketSerialNo).length >= 2) {
    const descLower = String(txDescription || '').toLowerCase();
    if (descLower.includes(String(bill.ticketSerialNo).toLowerCase())) score += 35;
  }
  return score;
}

function scorePaymentAffinity(payment, txDescription) {
  let score = 0;
  score += checkTokenAffinity(payment.clientName, txDescription) * 1.5;
  score += checkTokenAffinity(payment.branchName, txDescription);
  score += checkTokenAffinity(payment.loggedBy, txDescription) * 0.6;
  score += checkTokenAffinity(payment.personOfContact, txDescription) * 0.6;
  const descLower = String(txDescription || '').toLowerCase();
  if (payment.ticketSerialNo && String(payment.ticketSerialNo).length >= 2 && descLower.includes(String(payment.ticketSerialNo).toLowerCase())) {
    score += 45;
  }
  if (Array.isArray(payment.invoiceRefs)) {
    for (const ref of payment.invoiceRefs) {
      if (ref && String(ref).length >= 3 && descLower.includes(String(ref).toLowerCase())) {
        score += 50;
        break;
      }
    }
  }
  return score;
}

async function runStatementCrossCheck({
  mode,
  fileName,
  fileBase64,
  csvText,
  entries,
  dateToleranceDays = 2,
  allBills = [],
  complaintPaymentsOverride = null,
}) {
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
  } else if (csvText && String(csvText).trim()) {
    transactions = parseCSVText(csvText);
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
    throw new Error('0 transactions extracted. Please upload a text-based PDF, CSV, or Excel (.xlsx) bank statement, or use Screenshot Cross-Check.');
  }

  // Date window of checked transactions
  const allDates = transactions.map((t) => t.date).filter(Boolean).sort();
  const minDate = allDates[0];
  const maxDate = allDates[allDates.length - 1];

  // Expand query window by ±tol days
  const padStart = new Date(Date.parse(`${minDate}T00:00:00Z`) - tol * 86400000).toISOString().slice(0, 10);
  const padEnd = new Date(Date.parse(`${maxDate}T00:00:00Z`) + tol * 86400000).toISOString().slice(0, 10);

  // Normalize Attendance App bills (exclude REJECTED bills from matching)
  const normalizedBills = (allBills || [])
    .filter((b) => String(b.status || '').toUpperCase() !== 'REJECTED')
    .map((b) => {
      const claimedAmount = round2(b.totalClaimedAmount ?? b.claimedAmount ?? 0);
      const verifiedAmount = b.totalVerifiedAmount !== null && b.totalVerifiedAmount !== undefined
        ? round2(b.totalVerifiedAmount)
        : (b.verifiedAmount !== null && b.verifiedAmount !== undefined ? round2(b.verifiedAmount) : null);
      const approvedAmount = b.totalApprovedAmount !== null && b.totalApprovedAmount !== undefined
        ? round2(b.totalApprovedAmount)
        : (b.approvedAmount !== null && b.approvedAmount !== undefined ? round2(b.approvedAmount) : null);
      const primaryAmount = claimedAmount > 0 ? claimedAmount : (approvedAmount || verifiedAmount || 0);
      return {
        id: String(b.id),
        billNumber: b.billNumber || String(b.id),
        date: normalizeDateYMD(b.billDate || b.date || b.createdAt),
        employeeId: b.employeeId || '',
        employeeName: b.employeeName || 'Employee',
        siteName: b.siteName || 'General Site',
        clientName: b.clientName || '',
        billCategory: resolveBillCategory(b),
        ticketSerialNo: b.externalTicketSerialNo ? String(b.externalTicketSerialNo) : '',
        claimedAmount,
        verifiedAmount,
        approvedAmount,
        amount: primaryAmount,
        status: b.status || 'SUBMITTED',
        description: String(b.description || '').trim(),
      };
    })
    .filter((b) => b.amount > 0);

  const debits = transactions.filter((t) => t.debit > 0);
  const credits = transactions.filter((t) => t.credit > 0);

  // =========================================================================
  // 1. BANK DEBITS (Money Out / Paid) <-> ATTENDANCE BILL MANAGEMENT
  // =========================================================================
  const usedBillIds = new Set();
  const adjustedBillMap = {};
  const debitResults = [];
  const settledBillsBreakdown = [];

  for (let i = 0; i < debits.length; i++) {
    const tx = debits[i];
    const pool = normalizedBills
      .filter((b) => !usedBillIds.has(b.id) && daysDiff(tx.date, b.date) <= tol)
      .map((b) => ({ bill: b, affinity: scoreBillAffinity(b, tx.description), diff: daysDiff(tx.date, b.date) }))
      .sort((a, b) => (b.affinity - a.affinity) || (a.diff - b.diff))
      .map((x) => x.bill);

    let matchedByField = 'claimedAmount';
    let matched = findSubsetMatch(pool, tx.debit, 4, (b) => b.amount);

    // Fallback: match against approvedAmount or verifiedAmount if claimedAmount didn't match
    if (!matched) {
      const exactApproved = pool.find((b) => b.approvedAmount > 0 && Math.abs(b.approvedAmount - tx.debit) < 0.05);
      if (exactApproved) {
        matched = [exactApproved];
        matchedByField = 'approvedAmount';
      } else {
        const exactVerified = pool.find((b) => b.verifiedAmount > 0 && Math.abs(b.verifiedAmount - tx.debit) < 0.05);
        if (exactVerified) {
          matched = [exactVerified];
          matchedByField = 'verifiedAmount';
        }
      }
    }

    if (matched && matched.length > 0) {
      const enrichedMatchedBills = matched.map((b) => {
        const matchedAmt = matchedByField === 'approvedAmount'
          ? b.approvedAmount
          : matchedByField === 'verifiedAmount'
            ? b.verifiedAmount
            : b.amount;
        usedBillIds.add(b.id);
        adjustedBillMap[b.id] = {
          status: 'ADJUSTED',
          txIndex: i + 1,
          txDate: tx.date,
          txAmount: tx.debit,
          txDescription: tx.description,
          matchedCount: matched.length,
          matchedAmount: matchedAmt,
        };
        const item = {
          id: b.id,
          billNumber: b.billNumber,
          date: b.date,
          employeeId: b.employeeId,
          employeeName: b.employeeName,
          siteName: b.siteName,
          clientName: b.clientName,
          billCategory: b.billCategory,
          ticketSerialNo: b.ticketSerialNo,
          claimedAmount: b.claimedAmount,
          verifiedAmount: b.verifiedAmount,
          approvedAmount: b.approvedAmount,
          amount: matchedAmt,
          matchedAmount: matchedAmt,
          matchedByField,
          status: b.status,
          description: b.description,
        };
        settledBillsBreakdown.push({
          txIndex: i + 1,
          txDate: tx.date,
          txAmount: tx.debit,
          txDescription: tx.description,
          matchType: matched.length === 1 ? 'Single Bill Match' : `Combined (${matched.length} Bills)`,
          ...item,
        });
        return item;
      });

      const settledAgainstSummary = enrichedMatchedBills
        .map((m) => `${m.billNumber} | ${m.employeeName} | ${m.siteName}${m.ticketSerialNo ? ` (TKT #${m.ticketSerialNo})` : ''} — Rs. ${m.matchedAmount.toLocaleString()}`)
        .join(' + ');

      debitResults.push({
        index: i + 1,
        date: tx.date,
        amount: tx.debit,
        settledAmount: tx.debit,
        unsettledAmount: 0,
        description: tx.description,
        balance: tx.balance,
        status: 'ADJUSTED',
        matchedBills: enrichedMatchedBills,
        settledAgainstSummary,
        reason:
          enrichedMatchedBills.length === 1
            ? `Settled against ${enrichedMatchedBills[0].billNumber} (${enrichedMatchedBills[0].employeeName} — ${enrichedMatchedBills[0].siteName} — Rs. ${enrichedMatchedBills[0].matchedAmount.toLocaleString()})`
            : `Settled against ${enrichedMatchedBills.length} bills (${enrichedMatchedBills.map((m) => `${m.billNumber} [${m.employeeName}]`).join(' + ')}) = Rs. ${tx.debit.toLocaleString()}`,
      });
    } else {
      debitResults.push({
        index: i + 1,
        date: tx.date,
        amount: tx.debit,
        settledAmount: 0,
        unsettledAmount: tx.debit,
        description: tx.description,
        balance: tx.balance,
        status: 'NOT_ADJUSTED',
        matchedBills: [],
        settledAgainstSummary: '',
        reason: `No Bill Management entry found within ±${tol}d matching Rs. ${tx.debit.toLocaleString()}`,
      });
    }
  }

  // Bills inside the checked date window that did NOT match any bank debit
  const unadjustedBills = normalizedBills.filter(
    (b) => !usedBillIds.has(b.id) && b.date >= padStart && b.date <= padEnd
  );
  const unadjustedBillIds = unadjustedBills.map((b) => b.id);

  // =========================================================================
  // 2. BANK CREDITS (Money In / Received) <-> COMPLAINT APP PAYMENT RECEIVED
  // =========================================================================
  let complaintPayments = [];
  let complaintSyncWarning = null;
  if (Array.isArray(complaintPaymentsOverride)) {
    complaintPayments = complaintPaymentsOverride;
  } else if (credits.length > 0) {
    const cpRes = await fetchComplaintPaymentsFromAccounts(padStart, padEnd);
    complaintPayments = cpRes.payments || [];
    complaintSyncWarning = cpRes.warning || null;
  }

  const normalizedPayments = (complaintPayments || [])
    .map((p) => {
      const amount = round2(p.amount);
      const taxDeducted = round2(p.taxDeducted);
      const netAmount = p.netAmount !== undefined && p.netAmount !== null
        ? round2(p.netAmount)
        : (taxDeducted > 0 && amount > taxDeducted ? round2(amount - taxDeducted) : amount);
      return {
        id: p.id,
        date: normalizeDateYMD(p.date || p.createdDate || p.createdAt),
        createdDate: normalizeDateYMD(p.createdDate || p.createdAt),
        amount,
        taxDeducted,
        netAmount,
        clientName: p.clientName || 'Client',
        branchName: p.branchName || '',
        personOfContact: p.personOfContact || '',
        workNature: p.workNature || '',
        paymentStatus: p.paymentStatus || '',
        ticketSerialNo: p.ticketSerialNo ? String(p.ticketSerialNo) : '',
        ticketSubject: p.ticketSubject || '',
        assignedEmployee: p.assignedEmployee || '',
        loggedBy: p.loggedBy || 'Complaint Staff',
        invoiceRefs: Array.isArray(p.invoiceRefs) ? p.invoiceRefs : [],
        notes: String(p.notes || '').trim(),
      };
    })
    .filter((p) => p.amount > 0);

  const usedPaymentIds = new Set();
  const creditResults = [];
  const settledPaymentsBreakdown = [];

  for (let i = 0; i < credits.length; i++) {
    const tx = credits[i];
    const pool = normalizedPayments
      .filter((p) => {
        if (usedPaymentIds.has(p.id)) return false;
        const d1 = daysDiff(tx.date, p.date);
        const d2 = p.createdDate ? daysDiff(tx.date, p.createdDate) : 999;
        return Math.min(d1, d2) <= tol;
      })
      .map((p) => ({
        payment: p,
        affinity: scorePaymentAffinity(p, tx.description),
        diff: Math.min(daysDiff(tx.date, p.date), p.createdDate ? daysDiff(tx.date, p.createdDate) : 999),
      }))
      .sort((a, b) => (b.affinity - a.affinity) || (a.diff - b.diff))
      .map((x) => x.payment);

    let matchedByField = 'amount';
    let matched = findSubsetMatch(pool, tx.credit, 4, (p) => p.amount);

    // Fallback: match against netAmount (amount - taxDeducted) if tax was deducted at source
    if (!matched) {
      const exactNet = pool.find((p) => p.taxDeducted > 0 && Math.abs(p.netAmount - tx.credit) < 0.05);
      if (exactNet) {
        matched = [exactNet];
        matchedByField = 'netAmount';
      } else {
        const netSubset = findSubsetMatch(pool.filter((p) => p.taxDeducted > 0), tx.credit, 4, (p) => p.netAmount);
        if (netSubset) {
          matched = netSubset;
          matchedByField = 'netAmount';
        }
      }
    }

    if (matched && matched.length > 0) {
      const enrichedMatchedPayments = matched.map((p) => {
        const matchedAmt = matchedByField === 'netAmount' ? p.netAmount : p.amount;
        usedPaymentIds.add(p.id);
        const item = {
          ...p,
          matchedAmount: matchedAmt,
          matchedByField,
        };
        settledPaymentsBreakdown.push({
          txIndex: i + 1,
          txDate: tx.date,
          txAmount: tx.credit,
          txDescription: tx.description,
          matchType: matched.length === 1 ? 'Single Payment Match' : `Combined (${matched.length} Payments)`,
          ...item,
        });
        return item;
      });

      const settledAgainstSummary = enrichedMatchedPayments
        .map((m) => {
          const tkt = m.ticketSerialNo ? `TKT #${m.ticketSerialNo} | ` : '';
          const br = m.branchName ? ` - ${m.branchName}` : '';
          const work = m.workNature ? ` [${m.workNature}]` : '';
          return `${tkt}${m.clientName}${br}${work} (Payment #${m.id}, by ${m.loggedBy}) — Rs. ${m.matchedAmount.toLocaleString()}`;
        })
        .join(' + ');

      creditResults.push({
        index: i + 1,
        date: tx.date,
        amount: tx.credit,
        settledAmount: tx.credit,
        unsettledAmount: 0,
        description: tx.description,
        balance: tx.balance,
        status: 'ADJUSTED',
        matchedPayments: enrichedMatchedPayments,
        settledAgainstSummary,
        reason:
          enrichedMatchedPayments.length === 1
            ? `Payment received against ${enrichedMatchedPayments[0].ticketSerialNo ? `TKT #${enrichedMatchedPayments[0].ticketSerialNo} • ` : ''}${enrichedMatchedPayments[0].clientName}${enrichedMatchedPayments[0].branchName ? ` (${enrichedMatchedPayments[0].branchName})` : ''} — Payment #${enrichedMatchedPayments[0].id} by ${enrichedMatchedPayments[0].loggedBy}`
            : `Settled against ${enrichedMatchedPayments.length} Complaint Payments (${enrichedMatchedPayments.map((m) => `${m.ticketSerialNo ? `TKT #${m.ticketSerialNo}` : `#${m.id}`} ${m.clientName}`).join(' + ')}) = Rs. ${tx.credit.toLocaleString()}`,
      });
    } else {
      creditResults.push({
        index: i + 1,
        date: tx.date,
        amount: tx.credit,
        settledAmount: 0,
        unsettledAmount: tx.credit,
        description: tx.description,
        balance: tx.balance,
        status: 'NOT_ADJUSTED',
        matchedPayments: [],
        settledAgainstSummary: '',
        reason: complaintSyncWarning
          ? `Could not verify Complaint App payments (${complaintSyncWarning})`
          : `No Complaint App Payment Received found within ±${tol}d matching Rs. ${tx.credit.toLocaleString()}`,
      });
    }
  }

  const unmatchedComplaintPayments = normalizedPayments.filter((p) => !usedPaymentIds.has(p.id));

  const adjustedDebits = debitResults.filter((r) => r.status === 'ADJUSTED');
  const unadjustedDebits = debitResults.filter((r) => r.status === 'NOT_ADJUSTED');
  const adjustedCredits = creditResults.filter((r) => r.status === 'ADJUSTED');
  const unadjustedCredits = creditResults.filter((r) => r.status === 'NOT_ADJUSTED');

  const totalDebitAmount = round2(debits.reduce((s, d) => s + d.debit, 0));
  const adjustedDebitAmount = round2(adjustedDebits.reduce((s, d) => s + d.amount, 0));
  const unadjustedDebitAmount = round2(unadjustedDebits.reduce((s, d) => s + d.amount, 0));
  const debitSettlementPercent = totalDebitAmount > 0 ? round2((adjustedDebitAmount / totalDebitAmount) * 100) : 0;

  const totalCreditAmount = round2(credits.reduce((s, c) => s + c.credit, 0));
  const adjustedCreditAmount = round2(adjustedCredits.reduce((s, c) => s + c.amount, 0));
  const unadjustedCreditAmount = round2(unadjustedCredits.reduce((s, c) => s + c.amount, 0));
  const creditSettlementPercent = totalCreditAmount > 0 ? round2((adjustedCreditAmount / totalCreditAmount) * 100) : 0;

  const adjustedBillsTotalAmount = round2(settledBillsBreakdown.reduce((s, b) => s + (b.matchedAmount || 0), 0));
  const unadjustedBillsInPeriodAmount = round2(unadjustedBills.reduce((s, b) => s + (b.amount || 0), 0));
  const matchedComplaintPaymentsAmount = round2(settledPaymentsBreakdown.reduce((s, p) => s + (p.matchedAmount || 0), 0));
  const unmatchedComplaintPaymentsAmount = round2(unmatchedComplaintPayments.reduce((s, p) => s + (p.amount || 0), 0));

  return {
    mode: mode || 'STATEMENT',
    fileName: fileName || (mode === 'SCREENSHOT' ? 'Payment_Screenshot' : 'Bank_Statement'),
    period: `${minDate} to ${maxDate}`,
    minDate,
    maxDate,
    dateToleranceDays: tol,
    totalTransactions: transactions.length,
    summary: {
      debitCount: debits.length,
      totalDebitAmount,
      adjustedDebitCount: adjustedDebits.length,
      adjustedDebitAmount,
      unadjustedDebitCount: unadjustedDebits.length,
      unadjustedDebitAmount,
      debitSettlementPercent,
      adjustedBillsCount: settledBillsBreakdown.length,
      adjustedBillsTotalAmount,
      unadjustedBillsInPeriodCount: unadjustedBills.length,
      unadjustedBillsInPeriodAmount,

      creditCount: credits.length,
      totalCreditAmount,
      adjustedCreditCount: adjustedCredits.length,
      adjustedCreditAmount,
      unadjustedCreditCount: unadjustedCredits.length,
      unadjustedCreditAmount,
      creditSettlementPercent,
      matchedComplaintPaymentsCount: settledPaymentsBreakdown.length,
      matchedComplaintPaymentsAmount,
      unmatchedComplaintPaymentsCount: unmatchedComplaintPayments.length,
      unmatchedComplaintPaymentsAmount,
      complaintPaymentsChecked: normalizedPayments.length,
      complaintSyncWarning,
    },
    debitResults,
    creditResults,
    settledBillsBreakdown,
    unadjustedBills,
    settledPaymentsBreakdown,
    unmatchedComplaintPayments,
    adjustedBillMap,
    unadjustedBillIds,
  };
}

module.exports = {
  runStatementCrossCheck,
  parsePDFText,
  parseCSVText,
  findSubsetMatch,
  normalizeDateYMD,
};

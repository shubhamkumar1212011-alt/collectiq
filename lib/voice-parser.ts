import { formatLocalDateInput } from './risk-settings';

export interface ParsedVoiceBill {
  title: string;
  amount: string;
  dueDate: string;
  category: string;
  raw: string;
}

export function parseSpokenBill(transcript: string): ParsedVoiceBill {
  const raw = transcript.trim();
  let text = raw;

  // 1. Extract amount (supports numbers like 4500, 12,500, 2.5k, etc.)
  let amount = '';
  const kMatch = text.match(/\b(\d+(?:\.\d+)?)\s*k\b/i);
  if (kMatch) {
    amount = String(Math.round(parseFloat(kMatch[1]) * 1000));
    text = text.replace(kMatch[0], ' ');
  } else {
    const numMatches = [...text.matchAll(/\b\d[\d,]*(?:\.\d+)?\b/g)];
    if (numMatches.length > 0) {
      const cleaned = numMatches[0][0].replace(/,/g, '');
      amount = cleaned;
      text = text.replace(numMatches[0][0], ' ');
    }
  }

  // 2. Extract due date keywords (today/aaj, tomorrow/kal, next week)
  const d = new Date();
  let dueDate = formatLocalDateInput(d);
  if (/\b(tomorrow|kal)\b/i.test(text)) {
    d.setDate(d.getDate() + 1);
    dueDate = formatLocalDateInput(d);
    text = text.replace(/\b(due\s+)?(tomorrow|kal)\b/gi, ' ');
  } else if (/\b(today|aaj)\b/i.test(text)) {
    dueDate = formatLocalDateInput(d);
    text = text.replace(/\b(due\s+)?(today|aaj)\b/gi, ' ');
  } else if (/\b(next week|agle hafte)\b/i.test(text)) {
    d.setDate(d.getDate() + 7);
    dueDate = formatLocalDateInput(d);
    text = text.replace(/\b(due\s+)?(next week|agle hafte)\b/gi, ' ');
  }

  // 3. Guess category
  let category = 'Vendor / Stock';
  if (/\b(rent|kiraya|electricity|bijli|water|wifi|internet|bill|recharge)\b/i.test(raw)) {
    category = 'Rent & Utilities';
  } else if (/\b(salary|staff|worker|labour|maid|driver)\b/i.test(raw)) {
    category = 'Staff & Salary';
  } else if (/\b(personal|ghar|home|food|petrol|fuel|medical)\b/i.test(raw)) {
    category = 'Personal Expense';
  } else if (/\b(tax|gst|emi|loan|bank)\b/i.test(raw)) {
    category = 'Tax / EMI / Other';
  }

  // 4. Clean filler words to get clean party / expense title
  const title = text
    .replace(/\b(rupees|rs|inr|amount|bill|ka|ki|ke|ko|for|due|on|pay|to)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    title: title ? title.charAt(0).toUpperCase() + title.slice(1) : raw,
    amount,
    dueDate,
    category,
    raw,
  };
}

export function startVoiceDictation(options: {
  onResult: (transcript: string) => void;
  onEnd?: () => void;
  onError?: (msg: string) => void;
}) {
  if (typeof window === 'undefined') return null;
  const SpeechRec =
    (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
  if (!SpeechRec) {
    options.onError?.('Voice input is not supported in this browser. Try Chrome or Safari.');
    return null;
  }
  const recognition = new SpeechRec();
  recognition.lang = 'en-IN';
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;

  recognition.onresult = (event: any) => {
    const transcript = event?.results?.[0]?.[0]?.transcript || '';
    if (transcript) options.onResult(transcript);
  };
  recognition.onerror = (event: any) => {
    options.onError?.(event?.error === 'not-allowed' ? 'Microphone permission denied.' : 'Could not hear clearly, try again.');
  };
  recognition.onend = () => {
    options.onEnd?.();
  };

  if (typeof navigator !== "undefined" && navigator.mediaDevices?.getUserMedia) {
    navigator.mediaDevices
      .getUserMedia({ audio: true })
      .then((stream) => {
        stream.getTracks().forEach((t) => t.stop());
        try { recognition.start(); } catch {}
      })
      .catch(() => {
        try { recognition.start(); } catch {}
      });
  } else {
    recognition.start();
  }
  return recognition;
}

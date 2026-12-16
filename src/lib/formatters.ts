import type { SourceType } from '../types.ts';

export function formatThaiDateTime(isoString?: string | null): string {
  if (!isoString) return 'ไม่มีข้อมูลเวลา';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return 'ไม่มีข้อมูลเวลา';
  return new Intl.DateTimeFormat('th-TH', {
    timeZone: 'Asia/Bangkok',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function getCongestionMeta(level?: string | null) {
  switch (level) {
    case 'green':
      return {
        label: 'การจราจรคล่องตัว',
        shortLabel: 'คล่องตัว',
        dotColor: '#16A34A',
        textClass: 'text-[#15803D]',
      };
    case 'yellow':
      return {
        label: 'การจราจรปานกลาง',
        shortLabel: 'ปานกลาง',
        dotColor: '#EAB308',
        textClass: 'text-amber-700',
      };
    case 'orange':
      return {
        label: 'การจราจรหนาแน่น',
        shortLabel: 'หนาแน่น',
        dotColor: '#EA580C',
        textClass: 'text-orange-700',
      };
    case 'red':
      return {
        label: 'การจราจรติดขัด',
        shortLabel: 'ติดขัด',
        dotColor: '#DC2626',
        textClass: 'text-red-700',
      };
    default:
      return {
        label: 'ยังไม่มีข้อมูลการจราจร',
        shortLabel: 'ไม่มีข้อมูล',
        dotColor: '#94A3B8',
        textClass: 'text-slate-500',
      };
  }
}

export function getPm25StatusMeta(pm25?: number | null) {
  if (pm25 === null || pm25 === undefined) {
    return { label: 'ไม่มีข้อมูล', color: '#94A3B8', textClass: 'text-slate-500' };
  }
  if (pm25 <= 15) {
    return { label: 'ดีมาก', color: '#0EA5E9', textClass: 'text-sky-700' };
  }
  if (pm25 <= 25) {
    return { label: 'ดี', color: '#16A34A', textClass: 'text-[#15803D]' };
  }
  if (pm25 <= 37.5) {
    return { label: 'ปานกลาง', color: '#EAB308', textClass: 'text-amber-700' };
  }
  if (pm25 <= 75) {
    return { label: 'เริ่มมีผลกระทบ', color: '#EA580C', textClass: 'text-orange-700' };
  }
  return { label: 'มีผลกระทบต่อสุขภาพ', color: '#DC2626', textClass: 'text-red-700' };
}

export function getSourceTypeLabel(sourceType?: SourceType | string): string {
  switch (sourceType) {
    case 'LIVE_API':
      return 'ข้อมูลจริง (Live API)';
    case 'AI_VISION':
      return 'วิเคราะห์จริง (AI Vision)';
    case 'IOT_SENSOR':
      return 'เซนเซอร์จริง (IoT)';
    case 'TEST_DATA':
      return 'ข้อมูลทดสอบ (Test Data)';
    default:
      return 'ยังไม่มีการเชื่อมต่อ';
  }
}

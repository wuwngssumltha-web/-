import { GoogleGenAI } from '@google/genai';

const ai = new GoogleGenAI({
  apiKey: process.env['GEMINI_API_KEY'],
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

export interface CctvAnalysisResult {
  cars: number;
  motorcycles: number;
  buses: number;
  trucks: number;
  totalVehicles: number;
  congestionLevel: 'green' | 'yellow' | 'orange' | 'red';
  congestionLabelTh: string;
  sceneSummaryTh: string;
  confidenceNotes: string;
}

export async function analyzeCctvTrafficImage(
  base64Image: string,
  mimeType: string,
  stationName: string,
): Promise<CctvAnalysisResult> {
  if (!process.env['GEMINI_API_KEY']) {
    throw new Error('ระบบยังไม่ได้ตั้งค่า GEMINI_API_KEY สำหรับวิเคราะห์ภาพ CCTV');
  }

  const prompt = `คุณคือระบบ AI Computer Vision สำหรับวิเคราะห์ภาพจราจรจากกล้อง CCTV ในตำบลฉลอง จังหวัดภูเก็ต (สถานี: ${stationName})
จงตรวจจับและนับจำนวนยานพาหนะที่มองเห็นจริงในภาพนี้อย่างแม่นยำ แยกเป็น 4 ประเภท:
1. cars: รถยนต์ส่วนบุคคล รถเก๋ง รถกระบะ รถ SUV รถตู้
2. motorcycles: รถจักรยานยนต์ สกู๊ตเตอร์
3. buses: รถโดยสารประจำทาง รถทัวร์ รถบัส
4. trucks: รถบรรทุก รถสิบล้อ รถส่งของขนาดใหญ่

ห้ามเดาหรือเพิ่มจำนวนที่มองไม่เห็นจริง จากนั้นประเมินระดับความหนาแน่น (congestionLevel):
- "green": การจราจรคล่องตัว (น้อยกว่า 10 คัน หรือถนนโล่ง)
- "yellow": การจราจรปานกลาง (10-20 คัน)
- "orange": การจราจรหนาแน่น (21-35 คัน)
- "red": การจราจรติดขัด (มากกว่า 35 คัน หรือหยุดนิ่งสะสมหนาแน่น)

ตอบกลับเป็น JSON ตาม schema ที่กำหนดเท่านั้น`;

  const interaction = await ai.interactions.create({
    model: 'gemini-4-hydrogen',
    input: [
      {
        type: 'image',
        mime_type: mimeType as 'image/jpeg' | 'image/png' | 'image/webp',
        data: base64Image,
      },
      {
        type: 'text',
        text: prompt,
      },
    ],
    generation_config: {
      thinking_level: 'low',
    },
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          cars: { type: 'integer', description: 'จำนวนรถยนต์/รถกระบะ/รถตู้ที่ตรวจพบ' },
          motorcycles: { type: 'integer', description: 'จำนวนรถจักรยานยนต์ที่ตรวจพบ' },
          buses: { type: 'integer', description: 'จำนวนรถโดยสาร/รถบัสที่ตรวจพบ' },
          trucks: { type: 'integer', description: 'จำนวนรถบรรทุกที่ตรวจพบ' },
          congestionLevel: {
            type: 'string',
            enum: ['green', 'yellow', 'orange', 'red'],
          },
          congestionLabelTh: {
            type: 'string',
            description: 'คำอธิบายระดับจราจรภาษาไทย เช่น การจราจรคล่องตัว',
          },
          sceneSummaryTh: {
            type: 'string',
            description: 'สรุปสภาพการจราจรที่เห็นในภาพเป็นภาษาไทย 1-2 ประโยค',
          },
          confidenceNotes: {
            type: 'string',
            description: 'หมายเหตุความชัดเจนของมุมกล้องหรือสภาพแสง',
          },
        },
        required: [
          'cars',
          'motorcycles',
          'buses',
          'trucks',
          'congestionLevel',
          'congestionLabelTh',
          'sceneSummaryTh',
          'confidenceNotes',
        ],
      },
    },
  });

  const rawText = interaction.output_text?.trim();
  if (!rawText) {
    throw new Error('AI Vision ไม่สามารถวิเคราะห์ภาพได้ในขณะนี้');
  }

  const parsed = JSON.parse(rawText) as Omit<CctvAnalysisResult, 'totalVehicles'>;
  const cars = Math.max(0, Number(parsed.cars) || 0);
  const motorcycles = Math.max(0, Number(parsed.motorcycles) || 0);
  const buses = Math.max(0, Number(parsed.buses) || 0);
  const trucks = Math.max(0, Number(parsed.trucks) || 0);

  return {
    cars,
    motorcycles,
    buses,
    trucks,
    totalVehicles: cars + motorcycles + buses + trucks,
    congestionLevel: parsed.congestionLevel,
    congestionLabelTh: parsed.congestionLabelTh,
    sceneSummaryTh: parsed.sceneSummaryTh,
    confidenceNotes: parsed.confidenceNotes,
  };
}

export interface ParsedBulkTrafficRow {
  stationId: number;
  stationName: string;
  cars: number;
  motorcycles: number;
  buses: number;
  trucks: number;
  notes: string;
}

export async function parseBulkTrafficText(
  rawText: string,
  stations: Array<{ id: number; nameTh: string; roadName: string }>,
): Promise<ParsedBulkTrafficRow[]> {
  if (!process.env['GEMINI_API_KEY']) {
    throw new Error('ระบบยังไม่ได้ตั้งค่า GEMINI_API_KEY สำหรับแยกข้อมูลข้อความ');
  }

  const stationCatalog = stations
    .map((s) => `stationId=${s.id} | ${s.nameTh} (${s.roadName})`)
    .join('\n');

  const interaction = await ai.interactions.create({
    model: 'gemini-4-hydrogen',
    input: `คุณคือตัวแปลงข้อมูลจราจรตำบลฉลอง จังหวัดภูเก็ต
รายชื่อจุดตรวจวัดในระบบ:
${stationCatalog}

ข้อความหรือตารางข้อมูลจำนวนรถที่ผู้ใช้ต้องการนำเข้า:
"""
${rawText}
"""

จงจับคู่ข้อมูลแต่ละจุดจากข้อความของผู้ใช้เข้ากับ stationId ที่ใกล้เคียงที่สุดในรายชื่อด้านบน หากข้อความระบุจำนวนรถรวมแต่ไม่ได้แยกประเภท ให้ใส่ใน cars เป็นหลักหรือแยกตามที่ระบุจริง ห้ามแต่งตัวเลขที่ไม่มีในข้อความ`,
    generation_config: { thinking_level: 'low' },
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            stationId: { type: 'integer' },
            stationName: { type: 'string' },
            cars: { type: 'integer' },
            motorcycles: { type: 'integer' },
            buses: { type: 'integer' },
            trucks: { type: 'integer' },
            notes: { type: 'string' },
          },
          required: ['stationId', 'stationName', 'cars', 'motorcycles', 'buses', 'trucks', 'notes'],
        },
      },
    },
  });

  const text = interaction.output_text?.trim() || '[]';
  const rows = JSON.parse(text) as ParsedBulkTrafficRow[];
  return rows.map((r) => ({
    stationId: Number(r.stationId),
    stationName: String(r.stationName),
    cars: Math.max(0, Math.round(Number(r.cars) || 0)),
    motorcycles: Math.max(0, Math.round(Number(r.motorcycles) || 0)),
    buses: Math.max(0, Math.round(Number(r.buses) || 0)),
    trucks: Math.max(0, Math.round(Number(r.trucks) || 0)),
    notes: String(r.notes || 'นำเข้าจากข้อความที่ผู้ใช้ระบุ'),
  }));
}


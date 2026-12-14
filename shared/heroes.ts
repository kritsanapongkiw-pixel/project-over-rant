export type HeroId = 'vanguard' | 'aegis' | 'spectre' | 'pulse' | 'spark' | 'clown';
export type SkillSlot = 'q' | 'e' | 'f' | 'x';

export interface HeroPassiveMeta {
  name: string;
  shortDesc: string;
  icon: string;
}

export interface HeroSkillMeta {
  slot: SkillSlot;
  keyLabel: 'Q' | 'E' | 'F' | 'X';
  name: string;
  hudLabel: string;
  shortDesc: string;
  tip: string;
  cooldownSec: number; // 0 for Ultimate (uses 0-100% charge)
  maxCharges: number;
  icon: string;
}

export interface HeroDef {
  id: HeroId;
  name: string;
  role: string;
  roleShort: string;
  difficulty: 'เล่นง่าย' | 'ปานกลาง' | 'เทคนิคสูง';
  tagline: string;
  colorHex: string;
  colorNum: number;
  accentNum: number;
  visorNum: number;
  portraitUrl: string;
  badgeIcon: string;
  passive: HeroPassiveMeta;
  skills: Record<SkillSlot, HeroSkillMeta>;
}

export const HERO_ORDER: HeroId[] = ['vanguard', 'aegis', 'spectre', 'pulse', 'spark', 'clown'];

export const HEROES: Record<HeroId, HeroDef> = {
  vanguard: {
    id: 'vanguard',
    name: 'GAYGUARD',
    role: 'จู่โจมความเร็วสูง',
    roleShort: 'จู่โจม',
    difficulty: 'เล่นง่าย',
    tagline: 'นักสู้สายสปีดรีเซ็ตคูลดาวน์ พุ่งชนศัตรู กดป๊อปแฟลชกลางอากาศ ดูดเลือดไล่ล่า และต่อเวลาอัลติทุกคิล!',
    colorHex: '#EF4444',
    colorNum: 0xef4444,
    accentNum: 0xf87171,
    visorNum: 0xff2a2a,
    portraitUrl: '/heroes/vanguard.jpg',
    badgeIcon: '⚡',
    passive: {
      name: 'กระหายศึก (Bloodlust)',
      shortDesc: 'ทุกคิลเพิ่มความเร็ววิ่ง +15% นาน 2.5 วินาที และเติมกระสุนเข้าแม็กปืนที่ถืออยู่ทันที +35%',
      icon: '⚡'
    },
    skills: {
      q: {
        slot: 'q',
        keyLabel: 'Q',
        name: 'พุ่งหลบยุทธวิธี',
        hudLabel: 'พุ่งหลบ',
        shortDesc: 'พุ่งตัว 8 เมตร (2 ชาร์จ) หากพุ่งเฉียดศัตรูระยะ 1.9 ม. ทำดาเมจ 25 + กระแทก • ยิงเฮดช็อตลดคูลดาวน์ Q ลง 2 วิ!',
        tip: 'ยิงเข้าหัวบ่อยๆ จะพุ่งต่อเนื่องได้ไม่หยุด',
        cooldownSec: 7,
        maxCharges: 2,
        icon: '»'
      },
      e: {
        slot: 'e',
        keyLabel: 'E',
        name: 'ระเบิดแสง Pop-Flash',
        hudLabel: 'แฟลช',
        shortDesc: 'ปาระเบิดแฟลชทำให้ศัตรูตาพร่า 2.5 วิ • กด [E] ซ้ำขณะลอยอยู่เพื่อจุดระเบิดทันทีกลางอากาศ (ตาพร่านานขึ้นเป็น 3.0 วิ)!',
        tip: 'ปาข้ามกำแพงแล้วกด [E] ซ้ำทันที ศัตรูหลบไม่ทันแน่นอน',
        cooldownSec: 14,
        maxCharges: 1,
        icon: '✦'
      },
      f: {
        slot: 'f',
        keyLabel: 'F',
        name: 'อะดรีนาลีนดูดเลือด',
        hudLabel: 'ดูดเลือด',
        shortDesc: 'เพิ่มความเร็ววิ่ง +25%, รีโหลดไว +40% และทุกดาเมจที่ทำใส่ศัตรูจะดูดเลือดฮีลตัวเอง 20% นาน 5 วินาที',
        tip: 'เปิดตอนดวล 1v2 หรือบุกชิดตัวเพื่อยื้อเลือดจนชนะไฟต์',
        cooldownSec: 16,
        maxCharges: 1,
        icon: '▲'
      },
      x: {
        slot: 'x',
        keyLabel: 'X',
        name: 'กระสุนคลั่งต่อเนื่อง',
        hudLabel: 'ยิงคลั่ง',
        shortDesc: 'ยิงไวขึ้น +35% (+15% สำหรับ AWP/M870), แม็กไม่หมด, ทุกคิลรีเซ็ต [Q] เต็มทันที และต่อเวลาอัลติเพิ่ม +2.5 วิ (สูงสุด 14 วิ)!',
        tip: 'ยิ่งไล่เก็บศัตรูต่อเนื่อง อัลติยิ่งอยู่นานขึ้นเรื่อยๆ',
        cooldownSec: 0,
        maxCharges: 1,
        icon: '★'
      }
    }
  },
  aegis: {
    id: 'aegis',
    name: 'ROIDRAGE',
    role: 'แทงค์ / สวนกลับ',
    roleShort: 'แทงค์',
    difficulty: 'เล่นง่าย',
    tagline: 'ปราการเหล็กสายสวนกลับ เกราะพื้นฐาน 75 ระเบิดโล่ใส่หน้าศัตรู ดูดกระสุนแปลงเป็นเกราะ และดิ่งทุบพื้นจากฟ้า!',
    colorHex: '#2563EB',
    colorNum: 0x2563eb,
    accentNum: 0x60a5fa,
    visorNum: 0x38bdf8,
    portraitUrl: '/heroes/aegis.jpg',
    badgeIcon: '⬡',
    passive: {
      name: 'เกราะเสริมพลัง (Reactive Plating)',
      shortDesc: 'เกราะสูงสุดพื้นฐาน 75 (แทน 50) • เมื่อเกราะแตกเหลือ 0 จะเปิดม่านลดดาเมจ 30% นาน 1.5 วิ อัตโนมัติ (CD 15 วิ)',
      icon: '🛡️'
    },
    skills: {
      q: {
        slot: 'q',
        keyLabel: 'Q',
        name: 'กำแพงพลังงานระเบิดได้',
        hudLabel: 'โล่หน้า',
        shortDesc: 'กางโล่โค้ง 350 HP (10 วิ) ตัวเราและเพื่อนยิงทะลุได้ • กด [Q] ซ้ำเพื่อระเบิดโล่พุ่งไปข้างหน้า 5.5 ม. ทำดาเมจสูงสุด 60 + ผลักกระเด็น!',
        tip: 'กดค้าง [Q] เล็งวางโล่ • ศัตรูวิ่งประชิดโล่กด [Q] ซ้ำระเบิดใส่หน้าเลย!',
        cooldownSec: 15,
        maxCharges: 1,
        icon: '⬡'
      },
      e: {
        slot: 'e',
        keyLabel: 'E',
        name: 'ดูดซับพลังงาน & ซ่อมแซม',
        hudLabel: 'ดูดเกราะ',
        shortDesc: 'ชาร์จ 0.9 วิ ระหว่างชาร์จดูดซับดาเมจกระสุน 50% แปลงเป็น Armor ทันที (สูงสุด +60) และจบด้วยฮีล +35 HP!',
        tip: 'กดสวนตอนศัตรูสเปรย์ใส่ ยิ่งโดนยิงเกราะยิ่งหนา',
        cooldownSec: 16,
        maxCharges: 1,
        icon: '+'
      },
      f: {
        slot: 'f',
        keyLabel: 'F',
        name: 'คลื่นกระแทก / อุกกาบาตดิ่ง',
        hudLabel: 'ทุบพื้น',
        shortDesc: 'บนพื้น: ปล่อยคลื่น 5.5 ม. ดาเมจ 28 + สโลว์ 30% • กดกลางอากาศ (>1.35 ม.): ดิ่งลงพื้นระเบิด Meteor Slam รัศมี 7.5 ม. ดาเมจ 55!',
        tip: 'กระโดดจากสะพานกลางหรือ Jump Pad แล้วกด [F] กลางอากาศ!',
        cooldownSec: 12,
        maxCharges: 1,
        icon: '◎'
      },
      x: {
        slot: 'x',
        keyLabel: 'X',
        name: 'โดมเหล็กจั๊กเกอร์นอต',
        hudLabel: 'โดมเหล็ก',
        shortDesc: 'กางโดม 7 ม. (600 HP นาน 8 วิ) รับเกราะ +100, ลดดาเมจเข้า 30%, เพิ่มดาเมจยิงออก +15% และสโลว์ศัตรูที่บุกเข้ามา -25%!',
        tip: 'ยึดกลางสนาม ศัตรูที่ฝืนเดินเข้าโดมจะเดินช้าและเสียเปรียบหนัก',
        cooldownSec: 0,
        maxCharges: 1,
        icon: '⛨'
      }
    }
  },
  spectre: {
    id: 'spectre',
    name: 'MING GAY KING',
    role: 'ลอบสังหาร / เงาลวง',
    roleShort: 'ล่องหน',
    difficulty: 'เทคนิคสูง',
    tagline: 'ราชาเงาลวงตา แทงหลังแรงขึ้น 20% ปล่อยร่างโคลนหลอกให้ศัตรูยิง ยืนในควันตัวเองมองทะลุ+รีคูลดาวน์ไว และวาร์ปกลับได้!',
    colorHex: '#8B5CF6',
    colorNum: 0x8b5cf6,
    accentNum: 0xa78bfa,
    visorNum: 0xd946ef,
    portraitUrl: '/heroes/spectre.jpg',
    badgeIcon: '◈',
    passive: {
      name: 'แทงหลังเงียบกริบ (Silent Backstab)',
      shortDesc: 'โจมตีจากด้านหลังศัตรูแรงขึ้น +20% (ฟันมีดหลัง = 150 ดาเมจ ตายทันที!) และเสียงฝีเท้าเบาลง 50%',
      icon: '🗡️'
    },
    skills: {
      q: {
        slot: 'q',
        keyLabel: 'Q',
        name: 'ล่องหน & ร่างเงาลวงตา',
        hudLabel: 'ล่องหน',
        shortDesc: 'หายตัวล่องหน 5 วิ พร้อมปล่อยร่างเงาปลอมวิ่งล่อไปข้างหน้า (2.6 วิ) หากศัตรูหลงกลยิงร่างปลอม จะโดนเปิดตำแหน่งทะลุกำแพง 3.5 วิ!',
        tip: 'กด [Q] ขณะเดินออกมุม ร่างปลอมจะวิ่งต่อให้ศัตรูยิงฟรีแล้วเราอ้อมหลัง!',
        cooldownSec: 20,
        maxCharges: 1,
        icon: '◌'
      },
      e: {
        slot: 'e',
        keyLabel: 'E',
        name: 'ม่านควันลวงตา (One-Way)',
        hudLabel: 'ควันบังตา',
        shortDesc: 'สร้างควันทึบ 5 ม. (8 วิ) • เฉพาะ MING GAY KING ยืนในควันตัวเองมองทะลุชัดเจน และคูลดาวน์ [Q] กับ [F] เดินไวขึ้น 2 เท่า!',
        tip: 'ปาควันแล้วดักยิงจากด้านใน พร้อมชาร์จ [Q]/[F] ไวขึ้น 2 เท่า',
        cooldownSec: 13,
        maxCharges: 1,
        icon: '☁'
      },
      f: {
        slot: 'f',
        keyLabel: 'F',
        name: 'วาร์ปเงา & ดีดกลับจุดเดิม',
        hudLabel: 'วาร์ปเงา',
        shortDesc: 'วาร์ปข้ามจุดในระยะ 12 ม. (ร่าย 0.5 วิ) • ภายใน 3.5 วิ สามารถกด [F] ซ้ำเพื่อวาร์ปดีดกลับจุดเดิมทันทีแบบไม่มีดีเลย์!',
        tip: 'วาร์ปไปตุ๋ยหลัง 1 ศพ แล้วกด [F] ซ้ำดีดกลับที่ปลอดภัยทันที',
        cooldownSec: 15,
        maxCharges: 1,
        icon: '⇢'
      },
      x: {
        slot: 'x',
        keyLabel: 'X',
        name: 'ล่าเงามรณะ',
        hudLabel: 'ล่าเงา',
        shortDesc: 'มองเห็นศัตรูทุกคนทะลุกำแพง (เลือด <45% เรืองแสงสีทอง!) + วิ่งไว +20% นาน 9 วิ และทุกคิลมอบ Auto-Cloak ล่องหนฟรี 2 วิ!',
        tip: 'ไล่เก็บศัตรูเงาสีทองเพื่อต่อคอมโบล่องหนอัตโนมัติทีละคน!',
        cooldownSec: 0,
        maxCharges: 1,
        icon: '◉'
      }
    }
  },
  pulse: {
    id: 'pulse',
    name: 'PORNHUB',
    role: 'สอดแนม / สไนเปอร์เวหา',
    roleShort: 'สอดแนม',
    difficulty: 'ปานกลาง',
    tagline: 'จ้าวเวหาและข่าวกรอง ยิงแท็กเป้าหมาย โซนาร์เพิ่มดาเมจ ลอยเล็งกลางอากาศ และยิงเรลกันทะลุศัตรูหลายคนพร้อมคืนกระสุน!',
    colorHex: '#06B6D4',
    colorNum: 0x06b6d4,
    accentNum: 0x22d3ee,
    visorNum: 0x38f2ff,
    portraitUrl: '/heroes/pulse.jpg',
    badgeIcon: '⌖',
    passive: {
      name: 'แท็กเป้าหมาย (Target Tag)',
      shortDesc: 'ทุกนัดที่ยิงโดนศัตรูจะเผยตำแหน่งเป้าหมายทะลุกำแพงสั้นๆ 1.2 วินาที (แชร์ให้เพื่อนร่วมทีมใน TDM ด้วย)',
      icon: '⌖'
    },
    skills: {
      q: {
        slot: 'q',
        keyLabel: 'Q',
        name: 'ลูกดอกโซนาร์วิเคราะห์จุดอ่อน',
        hudLabel: 'โซนาร์',
        shortDesc: 'ส่งคลื่นสแกนทุก 1.5 วิ (6 วิ, รัศมี 18 ม.) เผยตำแหน่งศัตรูทะลุกำแพง และติดสถานะจุดอ่อน โดน PORNHUB ยิงแรงขึ้น +12%!',
        tip: 'ยิงโซนาร์ก่อนเปิดอัลติเรลกัน ยิงโดนเป้าที่ติดสแกนจะคืนกระสุนให้!',
        cooldownSec: 14,
        maxCharges: 1,
        icon: '⌖'
      },
      e: {
        slot: 'e',
        keyLabel: 'E',
        name: 'ระเบิดคลื่น EMP รีชาร์จ',
        hudLabel: 'EMP',
        shortDesc: 'รัศมี 6 ม. ทำลายโล่/ป้อม/ควัน + ใบ้ 4 วิ • หากทำลายอุปกรณ์หรือเจาะเกราะศัตรูได้ ลดคูลดาวน์ [E] ทันที 4 วิ และได้ Ult +8%!',
        tip: 'ปาใส่โล่ ROIDRAGE หรือป้อม S\'TANN เพื่อรีคูลดาวน์และปั่นอัลติไวสุดๆ',
        cooldownSec: 16,
        maxCharges: 1,
        icon: '⚡'
      },
      f: {
        slot: 'f',
        keyLabel: 'F',
        name: 'เจ็ตพุ่งทะยาน & ลอยเล็งเวหา',
        hudLabel: 'เจ็ตลอย',
        shortDesc: 'ดีดตัวพุ่งขึ้นฟ้า • กดคลิกขวา (ADS) กลางอากาศเพื่อลอยพยุงตัวช้าๆ นานสูงสุด 1.4 วิ พร้อมลดความเบี้ยวกลางอากาศลง 80%!',
        tip: 'กด [F] พุ่งขึ้นเหนือตู้คอนเทนเนอร์ แล้วคลิกขวาค้างสอยกลางอากาศ!',
        cooldownSec: 10,
        maxCharges: 1,
        icon: '⇪'
      },
      x: {
        slot: 'x',
        keyLabel: 'X',
        name: 'เรลกันทะลวงแนวตรง',
        hudLabel: 'เรลกัน',
        shortDesc: 'ปืนลำแสง 3 นัด แรง 150 ทะลุกำแพง 1 ชั้น (115) และยิงทะลุศัตรูหลายคนซ้อนกันได้ • ยิงโดนเป้าติดโซนาร์คืนกระสุน +1 นัด (สูงสุด 2 ครั้ง)!',
        tip: 'คอมโบ [Q] โซนาร์ + [X] เรลกัน ยิงทะลุกำแพงได้สูงสุดถึง 5 นัด!',
        cooldownSec: 0,
        maxCharges: 1,
        icon: '═'
      }
    }
  },
  spark: {
    id: 'spark',
    name: "S'TANN",
    role: 'วิศวกร / กับดักเลเซอร์',
    roleShort: 'วิศวกร',
    difficulty: 'ปานกลาง',
    tagline: 'ยอดวิศวกรกลยุทธ์ เร่งรอบป้อม Overclock ขึงลวดเลเซอร์กับระเบิด 2 ลูก ยิงตะขอดึงศัตรูเข้ามา และเสาพลาสม่าไล่ตามเป้า!',
    colorHex: '#F59E0B',
    colorNum: 0xf59e0b,
    accentNum: 0xfbbf24,
    visorNum: 0xff8c00,
    portraitUrl: '/heroes/spark.jpg',
    badgeIcon: '⚙',
    passive: {
      name: 'ช่างสนามอัจฉริยะ (Field Engineer)',
      shortDesc: "มองเห็นกับระเบิด/ป้อมศัตรูทะลุกำแพงระยะ 14 ม. • เมื่ออยู่ใกล้ป้อมตัวเอง (8 ม.) ป้อมยิงไวขึ้นและ S'TANN รีโหลดไว +20%",
      icon: '⚙'
    },
    skills: {
      q: {
        slot: 'q',
        keyLabel: 'Q',
        name: 'ป้อมปืนอัจฉริยะ & Overclock',
        hudLabel: 'ป้อมปืน',
        shortDesc: 'วางป้อม 120 HP (15 วิ) ล็อกเป้าศัตรูที่เราเพิ่งยิงโดนก่อน • กด [Q] ซ้ำสั่ง Overclock ยิงไว 2 เท่า นาน 2.5 วิ ก่อนระเบิดพังตัวเอง!',
        tip: 'ยิงสะกิดศัตรู 1 นัดแล้วกด [Q] ซ้ำเร่งรอบป้อมรุมยิงให้ร่วงในพริบตา',
        cooldownSec: 18,
        maxCharges: 1,
        icon: '⌘'
      },
      e: {
        slot: 'e',
        keyLabel: 'E',
        name: 'กับระเบิด & ลวดเลเซอร์คู่',
        hudLabel: 'ลวดเลเซอร์',
        shortDesc: 'วางกับระเบิด 75 ดาเมจ + สโลว์ 45% (2 วิ) + Reveal • หากวาง 2 ลูกห่างไม่เกิน 8 ม. จะเชื่อมเป็น Laser Tripwire ตัดเส้นระเบิดพร้อมกัน!',
        tip: 'วางกับระเบิดขวางประตู/ทางลาด 2 ข้าง สร้างกำแพงเลเซอร์ดักศัตรู!',
        cooldownSec: 12,
        maxCharges: 1,
        icon: '✹'
      },
      f: {
        slot: 'f',
        keyLabel: 'F',
        name: 'ตะขอสลิงดึงตัว / กระชากศัตรู',
        hudLabel: 'ตะขอสลิง',
        shortDesc: 'ยิงโดนกำแพง: โหนสลิงขึ้นที่สูง (กด Space กลางทางดีดตัวสูงขึ้น) • ยิงโดนศัตรูระยะ 22 ม.: ทำดาเมจ 30 และกระชากศัตรูพุ่งเข้ามาหา!',
        tip: 'เล็งดึงศัตรูเข้ามาใกล้แล้วปิดฉากด้วยลูกซอง M870 หรือกับระเบิด!',
        cooldownSec: 11,
        maxCharges: 1,
        icon: '⚓'
      },
      x: {
        slot: 'x',
        keyLabel: 'X',
        name: 'ลำแสงวงโคจรติดตามเป้า',
        hudLabel: 'ลำแสงไล่ล่า',
        shortDesc: 'เรียกเสาพลาสม่า 9 ม. จากฟ้านาน 4 วิ โดยลำแสงจะค่อยๆ เคลื่อนตัวไล่ตามศัตรูใกล้สุดในระยะ 12 ม. อัตโนมัติ (หลบใต้สะพานได้)',
        tip: 'ปาใส่พื้นที่เปิดกลางสนามเพื่อไล่บี้ศัตรูออกจากที่กำบัง!',
        cooldownSec: 0,
        maxCharges: 1,
        icon: '☄'
      }
    }
  },
  clown: {
    id: 'clown',
    name: 'MING THE CLOWN',
    role: 'ตัวปั่น / คุมโซน',
    roleShort: 'ตัวปั่น',
    difficulty: 'ปานกลาง',
    tagline: 'ตัวตลกสุดปั่นประจำสนาม วางกล่องเด้งดีดศัตรูลอยฟ้า ปาแก๊สหัวเราะฮีลตัวเอง สปริงหนีทิ้งระเบิด และเรียกคณะร่างโคลนถล่มทั้งแมพ!',
    colorHex: '#10B981',
    colorNum: 0x10b981,
    accentNum: 0x4ade80,
    visorNum: 0x34d399,
    portraitUrl: '/heroes/clown.jpg',
    badgeIcon: '🃏',
    passive: {
      name: 'เสียงหัวเราะแห่งความปั่น (Last Laugh)',
      shortDesc: 'เมื่อเลือดต่ำกว่า 50 วิ่งไวขึ้น +20% นาน 2.5 วิ (CD 12 วิ) • และทุกคิลจุดพลุคอนเฟตติระเบิดรอบศพทำดาเมจ 30 รัศมี 4.5 ม.!',
      icon: '🃏'
    },
    skills: {
      q: {
        slot: 'q',
        keyLabel: 'Q',
        name: 'กล่องตลกเด้งดึ๋ง (Jack-in-the-Box)',
        hudLabel: 'กล่องเด้ง',
        shortDesc: 'วางกล่องกับดัก 90 HP (14 วิ) เมื่อศัตรูเข้าใกล้ 4.2 ม. หรือกด [Q] ซ้ำ จะเด้งระเบิดทำดาเมจ 50 + สโลว์ 2 วิ + ดีดศัตรูลอยขึ้นฟ้า!',
        tip: 'กดค้าง [Q] เล็งวางดักมุมอับ หรือกด [Q] ซ้ำเพื่อสั่งดีดศัตรูลอยกลางไฟต์!',
        cooldownSec: 14,
        maxCharges: 1,
        icon: '🎁'
      },
      e: {
        slot: 'e',
        keyLabel: 'E',
        name: 'ระเบิดแก๊สหัวเราะ (Laughing Gas)',
        hudLabel: 'แก๊สหัวเราะ',
        shortDesc: 'ปาระเบิดแก๊สเขียวมรกตรัศมี 5.2 ม. (6.5 วิ) ศัตรูข้างในโดนดาเมจ 18/วิ + สโลว์ • ตัวเราและเพื่อนร่วมทีมยืนข้างในฮีลเลือด +10/วิ!',
        tip: 'ปาลงกลางจุดปะทะ ยืนสู้ในควันเขียวได้เปรียบทั้งฮีลทั้งสโลว์ศัตรู',
        cooldownSec: 15,
        maxCharges: 1,
        icon: '☠'
      },
      f: {
        slot: 'f',
        keyLabel: 'F',
        name: 'สปริงตัวตลก (Clown Bounce)',
        hudLabel: 'สปริงเด้ง',
        shortDesc: 'ดีดตัวพุ่งขึ้นฟ้าพร้อมทิ้งระเบิดมินิบอมบ์ไว้จุดเดิม ระเบิดหลัง 0.85 วิ ทำดาเมจ 45 รัศมี 4.2 ม. + กระแทกศัตรูที่ไล่ตาม!',
        tip: 'ใช้โดดหนีขึ้นตู้คอนเทนเนอร์พร้อมทิ้งระเบิดดักคนไล่ล่า!',
        cooldownSec: 10,
        maxCharges: 1,
        icon: '⤴'
      },
      x: {
        slot: 'x',
        keyLabel: 'X',
        name: 'คณะละครสัตว์ถล่ม (Clown Fiesta)',
        hudLabel: 'ร่างโคลน',
        shortDesc: 'เสกร่างโคลนหน้าตัวตลก 3 ตัววิ่งป่วน (5 วิ) + เกราะชั่วคราว +50 + วิ่งและยิงไว +25% นาน 7 วิ • ใครยิงโคลนโดนระเบิดสวน 35–40 ดาเมจ + เปิดแมพ!',
        tip: 'กดอัลติบุกพร้อมร่างโคลน 3 ตัว ศัตรูยิงผิดตัวโดนระเบิดสวนหน้าหงาย!',
        cooldownSec: 0,
        maxCharges: 1,
        icon: '🎪'
      }
    }
  }
};

export function isHeroId(val: unknown): val is HeroId {
  return (
    val === 'vanguard' ||
    val === 'aegis' ||
    val === 'spectre' ||
    val === 'pulse' ||
    val === 'spark' ||
    val === 'clown'
  );
}

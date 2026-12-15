export type SearchStatus = 'Активный' | 'Информационный' | 'Приостановлен' | 'Завершен';
export type ApplicationType = 'Город' | 'Лес' | 'Город + Лес';

export interface SearchPoint {
  id: string;
  number: number;
  name: string;
  address: string;
  coords: string;
}

export interface MapObject {
  id: string;
  type: 'Point' | 'LineString' | 'Polygon' | 'Circle';
  name: string;
  color: string;
  coordinates: any;
  radiusKm?: number;
}

export interface CallRecord {
  id: string;
  dateTime: string;
  targetName: string;
  phone: string;
  executor: string;
  text: string;
}

export type TestimonySource = 'Горячая линия' | 'Полиция' | 'Инфоргу' | 'В штабе' | 'Группой';
export type TestimonyStatus = 'Подтверждено' | 'Не подтверждено' | 'Сомнительно';

export interface TestimonyRecord {
  id: string;
  dateTime: string;
  fio: string;
  phone: string;
  description: string;
  source: TestimonySource;
  address: string;
  coords: string;
  status: TestimonyStatus;
  visibleOnMap: boolean;
}

export type GroupCategory = 
  | 'Лиса'
  | 'ГБР'
  | 'Ветер' 
  | 'Автоном' 
  | 'Кинолог' 
  | 'Пегас' 
  | 'БПЛА' 
  | 'Борт' 
  | 'Вода' 
  | 'МЧС' 
  | 'Полиция' 
  | 'Др Отряд';

export interface GroupTask {
  id: string;
  groupName: string;
  category: GroupCategory;
  date: string;
  leader: string;
  description: string;
  visibleOnMap: boolean;
  color?: string;
  gpxTracks: { name: string; coordinates: [number, number][] }[];
  attachedObjectIds: string[];
}

export interface GroupTrack {
  id: string;
  groupName: string;
  category: GroupCategory;
  date: string;
  leader: string;
  visibleOnMap: boolean;
  color?: string;
  gpxTracks: { name: string; coordinates: [number, number][] }[];
  report?: string;
  photos?: string[];
  videos?: string[];
}

export type InforgTaskType =
  | 'Поиск автономных групп'
  | 'Запрос ГБР'
  | 'Готовим Выезд'
  | 'Запрос ГОО'
  | 'Запрос ГКП'
  | 'Запрос на камеры БГ'
  | 'Оповещение Мегафон'
  | 'Оповещение Билайн'
  | 'Допрозвон'
  | 'Запрос печати ориентировок'
  | 'Запрос на карты'
  | 'Запрос на самокаты'
  | 'Запрос на Пеленг'
  | 'Запрос на ГСН'
  | 'Контроль ЛНС'
  | 'Запрос на кинологические расчеты'
  | 'Запрос Пегасов'
  | 'Запрос БПЛА'
  | 'Запрос Ангелов'
  | 'Пользовательский запрос';

export interface InforgTask {
  id: string;
  type: InforgTaskType;
  date: string;
  completed: boolean;
  description?: string;
  quantity?: number;
  centerCoords?: string;
  zoneBounds?: string;
  gridStep?: string;
  departureData?: {
    address: string;
    coords: string;
    time: string;
    dressCode: 'Город' | 'Лес' | 'Город/Лес';
    takeWith: string[];
    equipment: {
      navigators: number;
      walkieTalkies: number;
      flashlights: number;
      compasses: number;
      batteries: number;
      inverter: boolean;
      tape: boolean;
      powerBank: boolean;
      evacuationKit: boolean;
    };
    staffTeam: {
      registrar: boolean;
      cartographer: boolean;
      comms: 'Нет' | 'Аналог' | 'Цифра';
      camp: boolean;
      assistantCoordinator: boolean;
    };
    tech: {
      staffCar: boolean;
      offRoad: boolean;
      snowshoes: boolean;
      swampVehicle: boolean;
      sherp: boolean;
      tentKit: boolean;
    };
  };
}

export interface SearchGeneral {
  applicationType: ApplicationType;
  status: SearchStatus;
  requestDate: string;
  fio: string;
  birthDate: string;
  age: string;
  gender: 'Мужской' | 'Женский' | 'Не указан';
  missingDate: string;
  phone: string;
  missingAddress: string;
  registrationAddress: string;
  actualAddress: string;
  tiedPlaces: string;
  circumstances?: string;
  searchArea: string;
  foundCoords: string;
  health: string;
  features: string;
  specialFeatures: string;
  clothing: string;
  belongings: string;
  additionalInfo: string;
  applicant: string;
  police: string;
  relativesContacts: string;
  orientationPhoto: string | null;
  extraPhotos: string[];
  points: SearchPoint[];
  orientationText: string;
  isOrientationTextLocked: boolean;
}

export interface SearchReportCategoryStat {
  category: GroupCategory;
  groupsCount: number;
  totalKm: number;
}

export interface SearchReportItem {
  id: string;
  title: string;
  createdAt: string;
  periodFrom: string;
  periodTo: string;
  description: string;
  // 1–12. Сведения о пропавшем и заявке
  requestDate?: string;
  fio?: string;
  birthDate?: string;
  age?: string;
  gender?: string;
  missingDate?: string;
  missingAddress?: string;
  registrationAddress?: string;
  actualAddress?: string;
  foundCoords?: string;
  healthAndFeatures?: string;
  circumstances?: string;
  // 13-14. Прозвоны и свидетельства
  selectedCalls?: CallRecord[];
  selectedTestimonies?: TestimonyRecord[];
  // 15. Статистика треков групп за период
  totalGroupsCount?: number;
  categoryStats?: SearchReportCategoryStat[];
  // 16. Скриншот карты
  mapScreenshot?: string | null;
}

export interface SearchItem {
  id: string;
  name: string;
  status: SearchStatus;
  updated_at: string;
  isLocked?: boolean;
  general: SearchGeneral;
  calls: CallRecord[];
  testimonies: TestimonyRecord[];
  tasks: GroupTask[];
  tracks: GroupTrack[];
  inforgTasks: InforgTask[];
  mapObjects: MapObject[];
  transitRoutesOnMap?: string[];
  transitRouteColors?: Record<string, string>;
  reports?: SearchReportItem[];
}

export type TextStrokeStyle = 'dark' | 'light' | 'glow' | 'badge' | 'none';

export interface GtfsRoute {
  route_id: string;
  route_short_name: string;
  route_long_name: string;
  route_type: string;
  stops?: GtfsStop[];
  shape?: [number, number][];
}

export interface GtfsStop {
  stop_id: string;
  stop_name: string;
  stop_lat: number;
  stop_lon: number;
}
import { it, expect } from "vitest";
import { forecastRequest, solarPeriod } from "../forecast.js";
import { applyPlace, asksSolarMove, cityQuestion, confirmPlace, homePlace, localReturn, parsePlace, placeCaption, rememberedPlaces, textPlace } from "../solar-place.js";

const birth = { birthDate:"1993-11-16", birthTime:"12:00", birthLat:51.48, birthLng:0 };
const period = () => solarPeriod(birth, forecastRequest("Соляр 2027"));
const tokyo = textPlace("Токио", true)!;

it("keeps the instant and geocentric positions but recomputes houses, ASC and MC", () => {
  const anchor = period();
  const prior = anchor.chart!;
  const instants = [anchor.start,anchor.until];
  const header = applyPlace(anchor, tokyo);
  expect([anchor.start,anchor.until]).toEqual(instants);
  expect(anchor.chart!.planets.map(p=>p.longitude)).toEqual(prior.planets.map(p=>p.longitude));
  expect(anchor.chart!.aspects).toEqual(prior.aspects);
  expect(anchor.chart!.houses).not.toEqual(prior.houses);
  expect(anchor.chart!.ascendant).not.toEqual(prior.ascendant);
  expect(anchor.chart!.midheaven).not.toEqual(prior.midheaven);
  expect(anchor.chart!.ascendantDegree).toBe(Math.floor(anchor.chart!.houses![0] % 30));
  expect(anchor.chart!.midheavenDegree).toBe(Math.floor(anchor.chart!.houses![9] % 30));
  expect(anchor.solar).toContain("Аспекты соляра");
  expect(anchor.solar).toContain("Управитель ASC соляра");
  expect(header).toMatchObject({ year: 2027, place: "Токио, Япония", returnTime: "03:04" });
  expect(header.periodFrom).toBe("2027-11-17");
  expect(header.calculation.timezone).toBe("Asia/Tokyo");
  expect(anchor.solar).toContain("Токио");
  expect(anchor.solar).not.toContain("для места рождения");
  expect(anchor.solar).not.toContain("Asia/Tokyo");
});

it("confirms another calendar date only for the actual location", () => {
  const a = period();
  const stamp = localReturn(a,tokyo).stamp;
  const london = textPlace("Лондон",true)!;
  expect(confirmPlace(a,london,birth.birthDate)).toBeUndefined();
  expect(confirmPlace(a,tokyo,birth.birthDate)).toBe(stamp);
  expect(confirmPlace(a,tokyo,birth.birthDate,{deliveryId:"demo",original:"",birth:london,candidate:tokyo,confirmDate:stamp})).toBeUndefined();
  expect(applyPlace(a,{...london,provisional:true}).provisional).toBe(true);
  expect(a.solar).toContain("условны");
  expect(placeCaption(london)).toBe("Лондон, Великобритания");
});

it("uses the requested year and subject in past, future and neutral prompts", () => {
  expect(cityQuestion(2026, false, "female")).toBe("В каком городе ты встретила этот соляр?");
  expect(cityQuestion(2026, false, "male")).toBe("В каком городе ты встретил этот соляр?");
  expect(cityQuestion(2026, false, null)).toBe("Где ты встречал(а) этот соляр?");
  expect(cityQuestion(2027, true, "female")).toBe("В каком городе планируешь встретить этот соляр?");
  expect(cityQuestion(2024,false,"female","Иван")).toContain("контакта «Иван»");
});

it("resolves only one city and rejects invalid selection data", () => {
  expect(textPlace("Соляр 2027 в Москве")?.label).toBe("Москва");
  expect(textPlace("Встречу в Санкт-Петербурге")?.label).toBe("Санкт-Петербург");
  expect(textPlace("Пересчитай этот соляр для Москвы.")?.label).toBe("Москва");
  expect(textPlace("Пересчитай этот соляр на Москву.")?.label).toBe("Москва");
  expect(textPlace("А теперь пересчитай по Москве")?.label).toBe("Москва");
  expect(textPlace("а теперь пересчитай по мск")?.label).toBe("Москва");
  expect(textPlace("сменить город на Москву")?.label).toBe("Москва");
  expect(textPlace("Не по Москве")).toBeUndefined();
  expect(textPlace("для Санкт-Петербурга")?.label).toBe("Санкт-Петербург");
  expect(textPlace("для Казани")?.label).toBe("Казань");
  expect(textPlace("В Сочи или в Москве")).toBeUndefined();
  expect(textPlace("В Сочи или Москве")).toBeUndefined();
  expect(textPlace("Живу в Казани, соляр 2027")).toBeUndefined();
  expect(textPlace("Живу в Казани, соляр 2027 в Сочи")?.label).toBe("Сочи");
  expect(textPlace("Не в Сочи")).toBeUndefined();
  expect(textPlace("Не для Москвы")).toBeUndefined();
  expect(asksSolarMove("Пересчитай этот соляр для Москвы.")).toBe(true);
  expect(asksSolarMove("А теперь пересчитай по Москве")).toBe(true);
  expect(asksSolarMove("а теперь пересчитай по мск")).toBe(true);
  expect(asksSolarMove("Пересчитай этот соляр.")).toBe(false);
  expect(homePlace([{content:"Живу в Казани"}])?.label).toBe("Казань");
  expect(rememberedPlaces([{content:"Живу в Казани"}], textPlace("Сочи", true)).map(place => [place.hint, place.label]))
    .toEqual([["Прошлый соляр", "Сочи"], ["Город проживания", "Казань"]]);
  expect(homePlace([{content:"Живу в Сочи"},{content:"Живу в Казани"}])).toBeUndefined();
  for (const p of [{...tokyo,lat:91},{...tokyo,lng:Infinity},{...tokyo,label:"\n"}]) expect(()=>parsePlace(p)).toThrow();
});

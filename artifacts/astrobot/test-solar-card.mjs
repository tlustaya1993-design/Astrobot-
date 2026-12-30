// Standalone UI regression. No remote geocoding, accounts or real messages.
import { createServer } from "vite";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
process.env.PORT = "5194";
const root = fileURLToPath(new URL(".", import.meta.url));
const server = await createServer({
  root, server: { host: "127.0.0.1", hmr: false, allowedHosts: ["127.0.0.1"] },
  plugins: [{ name: "solar-fixture", configureServer(vite) {
    vite.middlewares.use("/solar-card-test", async (_req, res) => {
      res.setHeader("Content-Type","text/html; charset=utf-8");
      res.end(await vite.transformIndexHtml("/solar-card-test", `<!doctype html>
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <main style="padding:16px;overflow:auto;height:100dvh"></main>
        <script type="module">
          import React from "react";
          import {createRoot} from "react-dom/client";
          import "/src/index.css";
          import {SolarCityCard} from "/src/components/SolarCityCard.tsx";
          const card = {original:"Соляр 2027",deliveryId:"demo",birth:{label:"Казань",lat:55.8,lng:49.1},
            home:{label:"Москва",lat:55.75,lng:37.62},
            places:[
              {label:"Казань",lat:55.8,lng:49.1,hint:"Город рождения"},
              {label:"Москва",lat:55.75,lng:37.62,hint:"Город проживания"},
            ]};
          createRoot(document.querySelector("main")).render(React.createElement(SolarCityCard,{
            card, busy:false, question:"В каком городе ты планируешь встречать свой день рождения в 2027 году? Это важно для точности расчёта соляра.",
            onSelect: p=>window.choice=p
          }));
        </script>`));
    });
  }}],
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({channel: process.env.CHROME_CHANNEL || undefined});
  for (const width of [360, 1280]) for (const colorScheme of ["dark","light"]) {
    const page = await browser.newPage({ viewport: {width, height: 800}, colorScheme });
    page.setDefaultTimeout(10000);
    page.on("pageerror", e => console.error(e.message));
    await page.route("**/*", route => new URL(route.request().url()).hostname === "127.0.0.1" ?
      route.continue() : route.abort());
    await page.goto(server.resolvedUrls.local[0] + "solar-card-test");
    const submit = page.getByRole("button",{name:"Продолжить"});
    await submit.waitFor();
    assert(await submit.isDisabled());
    await page.getByText("Город рождения").click();
    await submit.click();
    assert.equal(await page.evaluate(()=>window.choice.label),"Казань");
    await page.getByText("Город проживания").click();
    await submit.click();
    assert.deepEqual(await page.evaluate(()=>[window.choice.label,!!window.choice.provisional]),["Москва",false]);
    assert.equal(await page.getByLabel("Пока не знаю").count(), 0);
    assert.equal(await page.getByText("Место встречи соляра").count(), 1);
    assert.equal(await page.getByText("Выберите город, в котором вы встретили или планируете встретить свой ДР. Если пока не знаете точно, укажите предполагаемый город.").count(), 1);
    assert.equal(await page.getByText("Место встречи ДР влияет на расчёт соляра. При изменении города прогноз можно пересчитать.").count(), 1);
    await page.getByPlaceholder("Выбрать город").fill("Сочи");
    assert(await submit.isDisabled());
    await page.getByText(/Сочи/).first().click();
    await submit.click();
    assert.match(await page.evaluate(()=>window.choice.label),/^Сочи/);
    assert(await page.evaluate(()=>[document.documentElement,document.querySelector("main"),document.querySelector("fieldset")]
      .every(el=>el.scrollWidth<=el.clientWidth+1)));
    console.log("OK", width, colorScheme);
    await page.close();
  }
} finally {
  await browser?.close();
  await server.close();
}

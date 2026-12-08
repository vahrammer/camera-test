# Camera Lab

Статичная страница для диагностики «камера открывается с большим зумом, уменьшить нельзя».

Ничего не уходит на сервер — всё считается в браузере. Работает только по **HTTPS** (или `localhost`),
поэтому и деплоим на GitHub Pages.

## Что умеет

- `index.html` — «лаборатория»: список камер, пресеты ограничений `getUserMedia`, живой
  `getSettings()`/`getCapabilities()`, ползунок zoom, сравнение CSS-кропа (`object-fit`),
  скан всех камер с кадрами, галерея снимков и отчёт (JSON / текст).
- `minimal.html` — чистый тест: `getUserMedia({video:true})` + `object-fit: contain` на весь экран,
  без какого-либо кропа. Если здесь широко, а в приложении узко — дело в приложении, не в камере.
- `cameras.html` — 4 слота под задние камеры (живое видео, где возможно) + кнопка скачивания JSON
  с `capabilities` и `settings` каждой камеры.
- `device.html` — без камеры: `navigator.*`, `userAgent`/Client Hints, `window.innerWidth/Height`,
  `screen.*`, ориентация и `visualViewport`, с журналом изменений на `resize` (удобно для раскладушек).

## Деплой на GitHub Pages

1. Создай пустой репозиторий на GitHub (публичный или приватный — Pages бесплатен в обоих).
2. Запушь содержимое этой папки в ветку `main` (или `master`):

   ```bash
   git init
   git add .
   git commit -m "camera lab"
   git branch -M main
   git remote add origin git@github.com:USER/REPO.git
   git push -u origin main
   ```

3. В репозитории открой **Settings → Pages** и поставь источник **GitHub Actions**
   (Source: `GitHub Actions`). Пуш в `main` сам запустит деплой из `.github/workflows/pages.yml`.
4. Через минуту страница будет на `https://USER.github.io/REPO/`. Открой её с телефона.

> Альтернатива без Actions: Settings → Pages → Source `Deploy from a branch` → ветка `main`, папка `/ (root)`.

## Как пользоваться (порядок проверки)

1. На телефоне открой `https://USER.github.io/REPO/`.
2. **Шаг 1** — «Разрешить камеру». Появится список камер (на Android их обычно несколько —
   одна передняя и 1–3 задних: широкая / теле / ультраширокая).
3. **Шаг 2** — жми пресеты по очереди и смотри на угол обзора:
   - `640×480` часто даёт **кроп** (зум) на многомегапиксельных сенсорах;
   - `1920×1080` / `3840×2160` обычно дают самый широкий нативный угол;
   - `1080p zoom:1` и `resizeMode:none` помогают поймать случай, когда зум накручивает браузер/HAL.
4. **Шаг 3** — проверь `getSettings().zoom` и `getCapabilities().zoom`:
   - есть диапазон zoom → двигай ползунок в минимум, жми «Сбросить на минимум»;
   - zoom отсутствует → зум аппаратный (выбран телевик) или это кроп; смотри скан камер.
5. **Шаг 4** — сравни CSS: тот же поток в `contain` (широко) против `cover` в квадрате/портрете (кроп).
6. **Шаг 5** — «Просканировать все камеры»: каждая камера откроется в 1080p, снимутся кадры
   и настройки — видно, какая камера «широкая», а какая — телевик, и какая выбрана по умолчанию.
7. **Шаг 6** — «Скопировать текст» / «Скачать JSON-отчёт» и пришли результат.

## Частые причины «зума» и фиксы

| Причина | Как увидеть в лабе | Фикс в приложении |
| --- | --- | --- |
| `object-fit: cover` в узком контейнере | шаг 4: `contain` широко, `cover` кроп | `object-fit: contain` или подобрать контейнер под соотношение кадра |
| Низкое разрешение (640×480) → кроп сенсора | шаг 2: `640×480` узко, `1080p/4K` широко | просить `width/height: {ideal: 1920}` и выше |
| Выбран телевик вместо широкой камеры | шаг 5: у одной из задних камер узкий угол | выбирать нужный `deviceId` или `facingMode` + проверка `getSettings()` |
| Браузер/HAL накрутил zoom | шаг 3: `settings.zoom > capabilities.zoom.min` | `track.applyConstraints({ advanced: [{ zoom: caps.zoom.min }] })` |

Пример «правильного» запроса:

```js
const stream = await navigator.mediaDevices.getUserMedia({
  video: {
    facingMode: { ideal: 'environment' },
    width: { ideal: 1920 },
    height: { ideal: 1080 },
  },
  audio: false,
});
const track = stream.getVideoTracks()[0];
const caps = track.getCapabilities?.();
if (caps?.zoom) {
  try { await track.applyConstraints({ advanced: [{ zoom: caps.zoom.min }] }); } catch {}
}
```

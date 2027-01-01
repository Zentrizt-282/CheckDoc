# CheckDoc

**CheckDoc** — простое офлайн-приложение для Android, чтобы смотреть документацию и рабочие файлы: PDF, Word (DOCX/DOC), Excel (XLSX/XLS/ODS/CSV), PowerPoint (PPTX/PPT/ODP), а также TXT, RTF и ODT — и вносить в них простые поправки. Документы, защищённые паролем (PDF, Word, Excel, PowerPoint и OpenDocument), открываются после ввода пароля. Дизайн — Material 3 (светлая и тёмная тема), иконка и логотип — плоский белый лист с карандашом на однотонном синем фоне. Приложение не требует интернета, регистрации и серверов: в манифесте нет разрешения `INTERNET`, все движки просмотра лежат внутри APK.

## Возможности

- **Главный экран**: список недавних документов (сортировка по времени открытия), цветные бейджи типов, размер и дата, быстрый поиск по названию, счётчик найденного.
- **Открытие документа**: кнопка «Открыть документ» вызывает системный выбор файлов (SAF); файл копируется в приватное хранилище приложения. Также CheckDoc открывает документы по «Открыть с помощью» и «Поделиться» из других приложений.
- **Меню карточки (⋮)**: «Открыть в другом приложении» (через FileProvider) и «Удалить» с подтверждением (удаляется только копия в приложении, исходный файл на устройстве не трогается).
- **Экран просмотра**: верхняя панель с кнопкой «Назад», именем файла, типом и размером; индикатор загрузки; понятные экраны ошибок с кнопкой «Открыть в другом приложении».
- **PDF**: обычные файлы — постраничное пролистывание свайпом, масштабирование (pinch-zoom, двойной тап 2.5×, перетаскивание при увеличении), индикатор «страница / всего» на встроенном `PdfRenderer`. PDF с паролем открываются в приложении: появляется форма «PDF защищён паролем», пароль проверяется только на устройстве (pdf.js), после ввода отрисовываются страницы с масштабированием двумя пальцами.
- **Таблицы**: лист показывается целиком — без обрезки строк и столбцов; переключение листов, горизонтальная и вертикальная прокрутка, числа и даты в русском формате. Большие листы (сотни тысяч строк) прокручиваются плавно: в DOM находится только видимое окно ячеек.
- **Пароли**: документы Word (DOCX/DOCM, DOC), Excel (XLSX/XLSM, XLS), PowerPoint (PPTX/PPTM, PPT) и OpenDocument (ODT, ODS, ODP), защищённые паролем на открытие, показывают экран «Документ защищён паролем» (для таблиц — «Таблица защищена паролем», для презентаций — «Презентация защищена паролем»). Пароль проверяется и расшифровка выполняется только на устройстве; после ввода документ открывается обычным просмотрщиком. Неверный пароль — сообщение «Неверный пароль» и возможность ввести его снова.
- **Редактирование**: кнопка-карандаш «Изменить» на верхней панели для TXT, CSV, DOCX, ODT, XLSX, XLS и ODS. Правки сохраняются в копию документа внутри CheckDoc (исходный файл на устройстве не меняется) и сразу показываются после перезагрузки. Подробности и ограничения — в разделе [«Редактирование документов»](#редактирование-документов).
- **Текст**: TXT, CSV, DOCX, DOC, ODT, RTF и ODP выводятся полностью, без порога по объёму.
- **Тёмная тема**: поддерживается на главном экране и во всех типах просмотрщика, включая режим правки (переключается системной темой).

## Поддерживаемые форматы

| Формат | Как показывается | Что остаётся за рамками |
|---|---|---|
| PDF (обычный) | Встроенный `PdfRenderer`, постраничный `ViewPager2`, зум и панорамирование | — |
| PDF с паролем | `pdf.js` 3.11 в WebView: форма ввода пароля, постраничная отрисовка, pinch-zoom | Файлы с нестандартной/повреждённой защитой — экран ошибки и кнопка внешнего открытия |
| DOCX, DOCM | `docx-preview` + `JSZip` в WebView: страница сохраняет исходный размер (A4 и т. п.) и поля документа и целиком масштабируется под ширину экрана; стили, выключка, списки, таблицы, изображения и колонтитулы — как в исходнике; автоматическая расстановка переносов отключена, текст не переверстывается под узкий экран | Шрифты Windows (Times New Roman, Calibri, Arial) заменяются системными шрифтами Android, поэтому возможны небольшие отличия в ширине символов; поле номера страницы в колонтитуле не подставляется; возможны отличия в сложной вёрстке |
| DOC (Word 97–2003) | `@file-viewer/doc`: форматирование, цвета, шрифты, размеры, абзацы, таблицы, изображения | Не гарантируется пиксельная точность сложной вёрстки Word |
| XLSX, XLSM, XLSB, XLS, ODS, CSV | `SheetJS` + собственная мобильная таблица: все строки и столбцы листа, переключение листов, объединённые ячейки | — (ячейка длиннее 32 767 символов обрезается — это предел самого формата Excel) |
| PPTX, PPTM, PPT (включая старый бинарный `.ppt`) | `@web-ppt/core`: слайды в SVG | Без анимации, переходов и видео; старый `.ppt` может отличаться позициями и размерами шрифтов |
| ODP | `@file-viewer/renderer-word` (ODP-рендер) + `JSZip`: слайды с фоном, текстом, фигурами, таблицами и изображениями, подписи «Слайд N из M» | Без анимации и видео |
| TXT | Собственное декодирование: UTF-8, UTF-16, CP1251 | — |
| RTF | Собственный парсер в JS: стили (полужирный, курсив, подчёркивание, цвет, размер), таблицы с шириной столбцов по `\cellx`, изображения PNG/JPEG | Объекты WMF/EMF и вложенные таблицы не поддерживаются |
| ODT | `JSZip` + XML: заголовки, списки, таблицы (без ограничения строк/столбцов), изображения (без ограничения числа картинок) | Не все стили ODF |
| Неизвестные форматы | Экран «Просмотр недоступен» | Кнопка «Открыть в другом приложении» |

Если документ не успел подготовиться за 45 секунд (таймаут снимается на время ввода пароля), показывается экран ошибки с предложением открыть его другим приложением. Повреждённые файлы (например, битый DOCX) приводят к экрану «Не удалось открыть документ». Поиск по тексту документа не предусмотрен — только поиск по названию в списке; в WebView работает системный pinch-zoom.

### Документы с паролем

| Формат | Как расшифровывается |
|---|---|
| PDF | `pdf.js` 3.11 в WebView: форма ввода пароля, страницы рисуются на canvas с pinch-zoom |
| DOCX/DOCM, XLSX/XLSM, PPTX/PPTM, DOC, XLS, PPT | `officecrypto-tool` 0.0.19 в `officecrypto.browser.js`: ECMA-376 Agile/Standard для OOXML и Office Binary RC4 / RC4 CryptoAPI / XOR для бинарных DOC, XLS (BIFF8/BIFF5), PPT; после снятия защиты файл открывается обычным просмотрщиком. Не поддерживаются файлы Word/Excel/PowerPoint 95 и старше, а также Extensible Encryption |
| ODT, ODS, ODP | Собственная реализация ODF в `officecrypto.browser.js`: PBKDF2-HMAC-SHA1, Blowfish-CFB (ODF 1.2) и AES-256-CBC (ODF 1.3), проверка по контрольной сумме и `manifest:size` |

Пароль не сохраняется и никуда не передаётся; при каждом открытии защищённого файла его нужно ввести заново. Документы, защищённые паролем, доступны только для просмотра (см. ниже). Если снять защиту не удалось (повреждённый файл, неподдерживаемый алгоритм, пароль не подошёл), показывается сообщение об ошибке и предложение открыть файл другим приложением.

## Редактирование документов

Кнопка-карандаш «Изменить» появляется на верхней панели только для форматов, которые CheckDoc умеет править. После нажатия в просмотрщике открывается панель «Режим правки» с кнопками «Отмена» и «Сохранить». Правки записываются в приватную копию документа в CheckDoc, исходный файл на устройстве не изменяется; после сохранения документ сразу перезагружается и показывается с изменениями (в списке обновляется размер файла).

| Формат | Что можно изменить | Что сохраняется в файле |
|---|---|---|
| TXT, CSV | Текст целиком в многострочном поле | Кодировка (UTF-8 с BOM и без, UTF-16LE/BE, Windows-1251, Windows-1252), BOM и переводы строк (CRLF/LF) |
| DOCX | Текст абзацев основного текста (до 4000 абзацев) | Меняется только `word/document.xml`; шрифт первого текстового фрагмента и оформление абзаца сохраняются, остальные файлы пакета (стили, рисунки, колонтитулы, таблицы) не трогаются |
| ODT | Текст абзацев и заголовков основного текста (до 4000 абзацев) | Меняется `content.xml`; оформление абзаца сохраняется, серии пробелов перекодируются в `text:s`; рисунки, таблицы и стили остаются |
| XLSX, XLS, ODS | Значение ячейки на активном листе (текст или число) | Книга перезаписывается через SheetJS с сохранением листов, формул и объединённых ячеек |

Порядок работы с таблицей: нажмите «Изменить», затем нажмите на ячейку — появится панель «Изменение ячейки · лист «…»» с полем ввода и кнопками «Применить» и «Отмена» (закрыть без применения — крестик). Повторное нажатие на другую ячейку переключает панель на неё. После правки нажмите «Сохранить» на верхней панели.

Допущения и ограничения простого редактирования:

- **Формулы не редактируются.** Ячейка с формулой открывается только для просмотра: в поле показывается `=C3*D3`, кнопка «Применить» скрыта, а при сохранении формула остаётся нетронутой. Для XLSX в `xl/workbook.xml` добавляется `<calcPr calcId="191029" fullCalcOnLoad="1"/>`, поэтому Excel и LibreOffice Calc пересчитывают формулы при открытии; в самом файле кэш значений формул не пересчитывается (в просмотрщике до пересчёта может показываться прежнее число).
- **Сложное оформление таблиц при сохранении может упрощаться**: значения, листы, формулы и объединённые ячейки сохраняются, но часть стилей, диаграммы, макросы, условное форматирование и настройки книги могут быть потеряны. Изменённая ячейка записывается как число (если ввод — число, в том числе с запятой и пробелами-разделителями групп: `1 234,50` → `1234.5`) или как текст; прежний числовой формат ячейки (дата, валюта) при этом не переносится. Пустое значение очищает ячейку. В режиме правки таблицы показывается предупреждение об этом.
- **Защищённые паролем документы — только просмотр**: после ввода пароля нажатие «Изменить» показывает сообщение «Документ защищён паролем: редактирование недоступно».
- **Только просмотр**: PDF, DOC/DOCM, RTF, PPTX/PPT/PPTM, ODP, XLSM/XLSB — кнопка «Изменить» для них не показывается.
- **Лимиты**: текст — до 2 000 000 символов (например, «Большой_текст.txt» 4,6 МБ не редактируется: сообщение «Файл слишком большой для редактирования на этом устройстве»), исходный DOCX/ODT/таблицы — до 25 МБ, результат сохранения — до 150 МБ. Если в DOCX/ODT больше 4000 абзацев, редактор не откроется: сообщение «Слишком много абзацев для редактирования на этом устройстве.».
- **DOCX/ODT**: оформление абзаца и шрифт первого текстового фрагмента сохраняются; выделение отдельных слов (полужирный, курсив, цвет внутри абзаца) и рисунки внутри изменённого абзаца не сохраняются, добавлять и удалять абзацы нельзя; колонтитулы, таблицы, сноски и надписи не правятся.
- **Отмена и отсутствие изменений**: «Отмена» срабатывает только по второму нажатию (кнопка меняется на «Точно отменить?», подтверждение действует 3 секунды), после чего документ перезагружается без сохранения. Если нажать «Сохранить», ничего не изменив, появится сообщение «Изменения не внесены.». Пока идёт сохранение, кнопки блокируются; при ошибке записи показывается сообщение «Не удалось сохранить изменения».

## Скриншоты

Все скриншоты сняты на эмуляторе Android 14 (API 34) в светлой теме, тёмная тема — отдельными кадрами (31–35, 42–43, 67–68). Полный набор лежит в [`docs/screenshots/`](docs/screenshots/). После замены логотипа на плоскую иконку «лист с карандашом» обновлены кадры 02 и 08, добавлен кадр 69.

| | |
|---|---|
| ![Пустой список](docs/screenshots/01-empty.png) 01. Пустое состояние | ![Главный экран](docs/screenshots/02-main.png) 02. Недавние документы |
| ![Низ списка](docs/screenshots/03-main-bottom.png) 03. Продолжение списка | ![Поиск](docs/screenshots/04-search.png) 04. Поиск по названию |
| ![Ничего не найдено](docs/screenshots/05-search-empty.png) 05. «Ничего не найдено» | ![Меню карточки](docs/screenshots/06-item-menu.png) 06. Меню документа |
| ![Удаление](docs/screenshots/07-delete-dialog.png) 07. Подтверждение удаления | ![Форматы](docs/screenshots/08-about-dialog.png) 08. Поддерживаемые форматы |
| ![PDF](docs/screenshots/09-pdf.png) 09. PDF | ![PDF зум](docs/screenshots/10-pdf-zoom.png) 10. PDF: двойной тап — увеличение 2.5× |
| ![PDF панорамирование](docs/screenshots/11-pdf-zoom-pan.png) 11. PDF: перетаскивание при увеличении | ![PDF страница 2](docs/screenshots/12-pdf-page2.png) 12. PDF: следующая страница |
| ![DOCX](docs/screenshots/13-docx.png) 13. DOCX: страница исходного размера — стили, списки, таблица | ![DOCX прокрутка](docs/screenshots/14-docx-scrolled.png) 14. DOCX: вторая страница |
| ![PPTX](docs/screenshots/15-pptx.png) 15. PPTX: слайды | ![PPT](docs/screenshots/16-ppt.png) 16. PPT (старый формат) |
| ![XLSX](docs/screenshots/17-xlsx.png) 17. XLSX: лист «Продажи» | ![XLSX прокрутка](docs/screenshots/18-xlsx-scrolled.png) 18. XLSX: прокрутка |
| ![XLSX лист 2](docs/screenshots/19-xlsx-sheet2.png) 19. XLSX: лист «Сводка» | ![XLS](docs/screenshots/20-xls.png) 20. XLS |
| ![Большая таблица](docs/screenshots/21-xlsx-big.png) 21. Большая таблица 700 × 60: показывается целиком, без предупреждений об обрезке | ![CSV](docs/screenshots/22-csv.png) 22. CSV |
| ![TXT](docs/screenshots/23-txt.png) 23. TXT (UTF-8) | ![TXT CP1251](docs/screenshots/24-txt-cp1251.png) 24. TXT в кодировке CP1251 |
| ![RTF](docs/screenshots/25-rtf.png) 25. RTF | ![ODT](docs/screenshots/26-odt.png) 26. ODT |
| ![ODT с картинкой](docs/screenshots/27-odt-image.png) 27. ODT с изображением | ![DOC](docs/screenshots/28-doc.png) 28. DOC (Word 97–2003): форматирование, шрифты и цвета |
| ![Ошибка DOCX](docs/screenshots/29-error-docx.png) 29. Повреждённый файл | ![ODP](docs/screenshots/30-odp.png) 30. ODP: слайды с текстом, фигурами и картинками |
| ![Тёмная тема](docs/screenshots/31-main-dark.png) 31. Тёмная тема: главный экран | ![DOCX тёмная](docs/screenshots/32-docx-dark.png) 32. Тёмная тема: DOCX |
| ![XLSX тёмная](docs/screenshots/33-xlsx-dark.png) 33. Тёмная тема: XLSX | ![XLSX тёмная прокрутка](docs/screenshots/34-xlsx-dark-scrolled.png) 34. Тёмная тема: XLSX, прокрутка |
| ![XLSX тёмная лист 2](docs/screenshots/35-xlsx-dark-sheet2.png) 35. Тёмная тема: XLSX, лист «Сводка» | ![RTF таблица и рисунок](docs/screenshots/36-rtf-table-image.png) 36. RTF: таблица с шириной столбцов и встроенный PNG |
| ![PDF с паролем](docs/screenshots/37-pdf-password.png) 37. PDF с паролем: запрос пароля | ![PDF неверный пароль](docs/screenshots/38-pdf-password-wrong.png) 38. PDF с паролем: неверный пароль |
| ![PDF открыт](docs/screenshots/39-pdf-password-opened.png) 39. PDF с паролем: страницы после ввода пароля | ![Большая таблица внизу](docs/screenshots/40-xlsx-big-bottom-right.png) 40. Большая таблица: строка 700 и столбец 60 |
| ![Большой текст](docs/screenshots/41-txt-big.png) 41. TXT 2,65 млн символов: без обрезки | ![ODP тёмная](docs/screenshots/42-odp-dark.png) 42. Тёмная тема: ODP |
| ![XLSX тёмная объединённые ячейки](docs/screenshots/43-xlsx-dark-merged.png) 43. Тёмная тема: XLSX, объединённые ячейки | ![DOCX как в исходнике](docs/screenshots/44-docx-faithful.png) 44. DOCX «Инструкционная карта»: исходная страница A4, выключка и рисунки без искажений |
| ![XLSX с паролем: запрос пароля](docs/screenshots/45-password-office-gate.png) 45. XLSX с паролем: запрос пароля | ![XLSX с паролем открыт](docs/screenshots/46-password-office-opened.png) 46. XLSX с паролем: данные после ввода пароля |
| ![ODS с паролем: запрос пароля](docs/screenshots/47-password-odf-gate.png) 47. ODS с паролем: запрос пароля | ![ODS с паролем открыт](docs/screenshots/48-password-odf-opened.png) 48. ODS с паролем: таблица после ввода пароля |
| ![DOC с паролем открыт](docs/screenshots/49-password-doc-opened.png) 49. DOC с паролем открыт | ![PPTX с паролем открыт](docs/screenshots/50-password-pptx-opened.png) 50. PPTX с паролем открыт |
| ![PPT с паролем открыт](docs/screenshots/51-password-ppt-opened.png) 51. PPT с паролем открыт | ![ODT с паролем открыт](docs/screenshots/52-password-odt-opened.png) 52. ODT с паролем открыт |
| ![Режим правки TXT](docs/screenshots/53-edit-txt.png) 53. Режим правки TXT | ![TXT после сохранения](docs/screenshots/54-edit-txt-saved.png) 54. TXT после сохранения: правка в документе |
| ![Режим правки DOCX](docs/screenshots/55-edit-docx.png) 55. Режим правки DOCX: абзацы документа | ![DOCX после сохранения](docs/screenshots/56-edit-docx-saved.png) 56. DOCX после сохранения: оформление, таблица и рисунок на месте |
| ![ODT после сохранения](docs/screenshots/57-edit-odt-saved.png) 57. ODT после сохранения: заголовок изменён | ![Правка ячейки XLSX](docs/screenshots/58-edit-xlsx-cell.png) 58. Правка ячейки XLSX: панель «Изменение ячейки» |
| ![XLSX после сохранения](docs/screenshots/59-edit-xlsx-saved.png) 59. XLSX после сохранения | ![XLS после сохранения](docs/screenshots/60-edit-xls-saved.png) 60. XLS после сохранения |
| ![ODS после сохранения](docs/screenshots/61-edit-ods-saved.png) 61. ODS после сохранения: изменённое число | ![Защищённый документ: правка недоступна](docs/screenshots/62-edit-protected.png) 62. Документ с паролем: правка недоступна |
| ![Слишком большой файл для правки](docs/screenshots/63-edit-too-large.png) 63. Слишком большой файл для правки | ![Подтверждение отмены правки](docs/screenshots/64-edit-cancel.png) 64. Подтверждение отмены правки |
| ![Сохранение без изменений](docs/screenshots/65-edit-no-changes.png) 65. Сохранение без изменений | ![Правка TXT в кодировке Windows-1251](docs/screenshots/66-edit-cp1251.png) 66. Правка TXT в кодировке Windows-1251 |
| ![Тёмная тема: режим правки TXT](docs/screenshots/67-edit-txt-dark.png) 67. Тёмная тема: режим правки TXT | ![Тёмная тема: правка ячейки XLSX](docs/screenshots/68-edit-xlsx-dark.png) 68. Тёмная тема: правка ячейки XLSX |
| ![Иконка CheckDoc в меню приложений](docs/screenshots/69-app-icon.png) 69. Новая иконка CheckDoc в меню приложений Android (адаптивная иконка) | |

## Стек и структура проекта

- Kotlin 1.9.24, Android Views + Material Components 1.12.0 (тема `Theme.Material3.DayNight.NoActionBar`), ViewBinding, RecyclerView, ViewPager2, ViewModel + StateFlow, корутины.
- Gradle 8.7, Android Gradle Plugin 8.5.2, JDK 17+ (проверено на JDK 21), `compileSdk`/`targetSdk` 34, `minSdk` 26 (Android 8.0+).
- Хранение: приватная папка `filesDir/documents/` и JSON-индекс `filesDir/documents_index.json` (без базы данных).
- Просмотр PDF без пароля: `PdfRenderer` + `ViewPager2` (`PdfPageAdapter`, `PdfPageRenderer`, `ZoomableImageView`).
- Просмотр Office-документов, защищённых PDF и остальных форматов: локальная страница `assets/viewer/viewer.html` в `WebView`; Kotlin-мост `AndroidDoc` сообщает о готовности или ошибке рендера (`ready()`, `error()`, `waitForInput()`, `working()`) и принимает сохранённый после правки файл (`saveDocument(base64, ext)`). Файл документа отдаётся WebView через `shouldInterceptRequest` по адресу `https://appassets.androidplatform.net/doc/<имя>`. Если `PdfRenderer` выбрасывает `SecurityException` (PDF зашифрован), `ViewerActivity` открывает тот же файл в WebView с типом `pdf`.
- Пароли: Office- и ODF-документы расшифровываются в WebView бандлом `assets/viewer/libs/officecrypto.browser.js` (`officecrypto-tool` + `JSZip` + `pako` + `egoroof-blowfish` + `crypto-js`/`@noble/hashes`); PDF — в `pdf.js`. Повторно защищённый документ никуда не загружается: всё происходит на устройстве.
- Редактирование: JS-модуль `window.CheckDocEditor` в `viewer.js` (режим правки TXT/CSV, абзацев DOCX/ODT и ячеек таблиц), сохранение — `DocBridge.saveDocument` → `DocumentRepository.replaceContent(id, bytes)` (атомарная запись через временный файл, обновление размера и MIME в индексе).
- DOCX рендерится без переверстки: `docx-preview` получает исходные размеры страницы и полей (`ignoreWidth: false`, `ignoreHeight: false`), а `fitDocxPages()` в `viewer.js` масштабирует страницы под ширину экрана (CSS `zoom`, пересчёт при повороте экрана). CSS отключает навязанный библиотекой `hyphens: auto` и не переопределяет размеры изображений, поэтому переносы строк, выключка по ширине, обтекание рисунков, таблицы и колонтитулы остаются как в документе.
- Безопасность рендера: HTML/SVG после сторонних движков проходит собственную санитизацию DOM (запрещены скрипты, iframe, object/embed, формы, обработчики событий; разрешены `style`, SVG, `data:`/`blob:`-изображения); внутри `doc-render.browser.js` используется DOMPurify 3.5.2.
- Иконка: адаптивная и плоская — векторный слой `ic_launcher_foreground.xml` (белый лист с голубым загнутым уголком, строками и карандашом; без градиентов, объёма и теней) на однотонном фоне `launcher_background` `#2457D6`, плюс монохромный вектор `ic_launcher_monochrome.xml` (контурный лист с карандашом) для тематических значков Android 13+. В шапке главного экрана — вектор `ic_logo.xml` (тот же знак на синем скруглённом квадрате 44dp); `ic_documents.xml` — контурный значок для пустого состояния. Исходный PNG `Material Blue Document Edit Icon.png` остаётся в корне проекта как референс и в приложении не используется.

```
app/src/main/
├── AndroidManifest.xml
├── java/com/checkdoc/app/
│   ├── CheckDocApp.kt
│   ├── data/DocumentRepository.kt      # импорт, индекс, удаление, открытие
│   ├── model/DocumentEntry.kt
│   ├── ui/main/                        # MainActivity, MainFragment, MainViewModel, DocumentAdapter
│   ├── ui/viewer/                      # ViewerActivity, PdfPageAdapter, PdfPageRenderer, ZoomableImageView
│   └── util/                           # DocumentTypes, Formatters, FileOpener
├── res/                                # layout, drawable (векторные иконки), values, values-night, menu, xml
└── assets/viewer/
    ├── viewer.html, viewer.js, viewer.css
    ├── libs/                           # docx-preview, jszip, xlsx, web-ppt, pdf.js (+ worker, standard_fonts),
    │                                   # odp.browser.js, doc-render.browser.js, officecrypto.browser.js
    └── licenses/                       # тексты лицензий библиотек
app/src/test/java/com/checkdoc/app/util/  # DocumentTypesTest, FormattersTest (21 тест)
docs/
├── DIALOG_LOG.md, PLANS_LOG.md         # журналы диалога и планов
└── screenshots/                        # 69 скриншотов
```

## Сборка и установка

Требования: JDK 17 или новее, Android SDK с платформой 34 и build-tools 34.0.0, переменная `ANDROID_HOME` или файл `local.properties` с `sdk.dir=...`.

```powershell
# Из корня проекта
.\gradlew.bat assembleDebug --console=plain

# APK появится здесь (имя файла совпадает с названием приложения):
# app\build\outputs\apk\debug\CheckDoc.apk

# Установка на подключённое устройство или эмулятор
adb install -r app\build\outputs\apk\debug\CheckDoc.apk
```

Имя APK-файла `CheckDoc.apk` задано в `app/build.gradle.kts` для всех вариантов сборки (`debug` и `release`), поэтому старый `app-debug.apk` больше не создаётся.

Готовый APK также прикреплён к релизу [CheckDoc 1.0.0](https://github.com/Zentrizt-282/CheckDoc/releases/tag/v1.0.0) на GitHub.

### Юнит-тесты

```powershell
.\gradlew.bat testDebugUnitTest --console=plain
```

Тесты покрывают определение типов файлов по расширению и MIME, включая ODP и доступность редактирования для TXT/CSV/DOCX/ODT/XLSX/XLS/ODS (`DocumentTypesTest`, 12 тестов) и форматирование размеров, дат и числительных (`FormattersTest`, 9 тестов) — всего 21 тест.

> **Если в пути к профилю пользователя есть кириллица** (например, `C:\Users\Игорь`), Gradle может не найти класс `GradleWorkerMain` при запуске unit-тестов. Обход: указать `GRADLE_USER_HOME` на путь только из ASCII-символов, например через junction:
>
> ```powershell
> New-Item -ItemType Junction -Path C:\Users\Public\cd-gradle-home -Target "$env:USERPROFILE\.gradle"
> $env:GRADLE_USER_HOME = 'C:\Users\Public\cd-gradle-home'
> .\gradlew.bat testDebugUnitTest --console=plain
> ```
>
> Для `assembleDebug` и `installDebug` это не требуется.

## Приватность и офлайн-работа

- В манифесте нет разрешения `INTERNET`, приложение не делает сетевых запросов. Пароли от PDF, Office- и OpenDocument-файлов проверяются и применяются локально внутри WebView и никуда не передаются; пароль не сохраняется на диске.
- Правки сохраняются только в приватную копию документа внутри CheckDoc; исходный файл на устройстве не изменяется. Поскольку в манифесте разрешено системное резервное копирование (`android:allowBackup="true"`), приватная папка приложения (документы и правки) может попасть в резервную копию устройства.
- Документы хранятся только в приватном каталоге приложения; доступ к ним других приложений возможен лишь по явному действию «Открыть в другом приложении» через `FileProvider` с временным разрешением.
- При удалении документа из CheckDoc удаляется только копия внутри приложения.

## Сторонние библиотеки и лицензии

| Библиотека | Версия | Назначение | Лицензия |
|---|---|---|---|
| [docx-preview](https://github.com/VolodymyrBaydalka/docxjs) | 0.3.3 | Рендер DOCX/DOCM в HTML | Apache-2.0 |
| [JSZip](https://github.com/Stuk/jszip) | 3.10.1 (3.10.2 в `officecrypto.browser.js`) | Чтение и пересборка ZIP-контейнеров DOCX/ODT/ODP/ODS/XLSX | MIT (в бандле — MIT OR GPL-3.0-or-later) |
| [SheetJS Community Edition](https://sheetjs.com/) | 0.18.5 | Чтение и запись таблиц XLSX/XLSM/XLSB/XLS/ODS/CSV, правка ячеек | Apache-2.0 |
| [@web-ppt/core](https://www.npmjs.com/package/@web-ppt/core) | 1.1.0 | Рендер PPTX/PPTM/PPT в SVG | MIT |
| [pdfjs-dist](https://mozilla.github.io/pdf.js/) | 3.11.174 | Просмотр PDF с паролем (legacy-сборка, worker, standard_fonts) | Apache-2.0 |
| [@file-viewer/doc](https://www.npmjs.com/package/@file-viewer/doc) | 3.4.5 | Рендер DOC (Word 97–2003) в `doc-render.browser.js` | MIT |
| [@file-viewer/renderer-word](https://www.npmjs.com/package/@file-viewer/renderer-word) | 3.4.5 | Разбор бинарного DOC и рендер ODP в `odp.browser.js` | Apache-2.0 |
| [DOMPurify](https://github.com/cure53/DOMPurify) | 3.5.2 | Санитизация в составе `doc-render.browser.js` (DOC/ODP) | Apache-2.0 / MPL-2.0 |
| [officecrypto-tool](https://www.npmjs.com/package/officecrypto-tool) | 0.0.19 | Расшифровка документов Office с паролем (DOCX/XLSX/PPTX/DOC/XLS/PPT) в `officecrypto.browser.js` | MIT |
| [cfb](https://www.npmjs.com/package/cfb) | 1.2.2 | Чтение составных файлов OLE (DOC/XLS/PPT) в составе `officecrypto-tool` | Apache-2.0 |
| [crypto-js](https://www.npmjs.com/package/crypto-js) | 4.2.0 | AES/RC4/SHA в составе `officecrypto.browser.js` | MIT |
| [xml2js](https://www.npmjs.com/package/xml2js) (+ sax, xmlbuilder) | 0.6.2 | Разбор XML в составе `officecrypto-tool` | MIT (sax — BlueOak-1.0.0) |
| [@noble/hashes](https://www.npmjs.com/package/@noble/hashes) | 1.8.0 | Хеши и HMAC в составе `officecrypto.browser.js` | MIT |
| [egoroof-blowfish](https://www.npmjs.com/package/egoroof-blowfish) | 4.0.3 | Blowfish-CFB для ODF 1.2 в `officecrypto.browser.js` | MIT |
| [pako](https://www.npmjs.com/package/pako) | 1.0.11 | Распаковка Deflate в ODF-расшифровке | MIT AND Zlib |
| [buffer](https://www.npmjs.com/package/buffer), [events](https://www.npmjs.com/package/events) | 6.0.3 / 3.3.0 | Полифилы Node.js в составе `officecrypto.browser.js` | MIT |
| AndroidX, Material Components | см. `app/build.gradle.kts` | UI, ViewModel, RecyclerView, ViewPager2 | Apache-2.0 |

Тексты лицензий движков лежат в `app/src/main/assets/viewer/licenses/`.

## Журналы проекта

- [`docs/DIALOG_LOG.md`](docs/DIALOG_LOG.md) — журнал диалога: запросы пользователя, как они поняты, итоги по шагам.
- [`docs/PLANS_LOG.md`](docs/PLANS_LOG.md) — журнал планов: этапы, решения и допущения, ограничения, что сделано и как проверено.

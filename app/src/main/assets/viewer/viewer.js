/*
 * CheckDoc — офлайн-просмотрщик документов.
 * Работает внутри WebView: страница и все библиотеки отдаются из assets приложения,
 * сам документ — из приватной папки приложения. Сеть не используется.
 */
(function () {
    'use strict';

    var params = new URLSearchParams(window.location.search);
    var docType = (params.get('type') || '').toLowerCase();
    var fileName = params.get('file') || '';

    var statusEl = document.getElementById('status');
    var statusTextEl = document.getElementById('statusText');
    var contentEl = document.getElementById('content');

    var bridge = window.AndroidDoc || null;
    var readySent = false;
    var failed = false;

    // Максимальная длина текста ячейки таблицы (предел Excel — 32 767 символов).
    var MAX_CELL_CHARS = 32767;

    // ---------------------------------------------------------------------------------------------
    // Связь с приложением и обработка ошибок
    // ---------------------------------------------------------------------------------------------

    function callBridge(method, arg) {
        try {
            if (bridge && typeof bridge[method] === 'function') {
                // Важно: у ready() нет параметров. Если передать даже undefined, WebView
                // не найдёт Java-метод с такой арностью и выбросит «Method not found».
                if (arguments.length > 1 && arg !== undefined) {
                    bridge[method](arg);
                } else {
                    bridge[method]();
                }
            }
        } catch (_) {
            // Мост может отсутствовать при отладке в браузере — это не ошибка просмотра.
        }
    }

    function setStatus(text) {
        if (statusTextEl) statusTextEl.textContent = text;
    }

    function userError(message) {
        var error = new Error(message);
        error.userMessage = message;
        return error;
    }

    function messageForError(error) {
        if (error && error.userMessage) return error.userMessage;
        var raw = String((error && (error.message || error)) || '').toLowerCase();
        if (/password|encrypted|encrypt|bad password|парол/.test(raw)) {
            return 'Не удалось снять защиту пароля. Откройте файл в другом приложении.';
        }
        if (/out of memory|allocation failed|memory limit|couldn't allocate/.test(raw)) {
            return 'Файл слишком большой для просмотра на этом устройстве. Попробуйте открыть его в другом приложении.';
        }
        return 'Не удалось открыть документ. Возможно, файл повреждён или имеет неподдерживаемый формат.';
    }

    function notifyReady() {
        if (readySent || failed) return;
        readySent = true;
        if (statusEl) statusEl.hidden = true;
        contentEl.hidden = false;
        callBridge('ready');
    }

    function fail(error) {
        if (failed) return;
        failed = true;
        if (statusEl) statusEl.hidden = true;
        contentEl.hidden = true;
        callBridge('error', messageForError(error));
    }

    window.addEventListener('error', function (event) {
        if (!readySent) fail(event.error || event.message);
    });
    window.addEventListener('unhandledrejection', function (event) {
        if (!readySent) fail(event.reason);
    });

    // ---------------------------------------------------------------------------------------------
    // DOM и текст
    // ---------------------------------------------------------------------------------------------

    function el(tag, className, text) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined && text !== null) node.textContent = String(text);
        return node;
    }

    function showContent() {
        var fragment = document.createDocumentFragment();
        for (var i = 0; i < arguments.length; i++) {
            if (arguments[i]) fragment.appendChild(arguments[i]);
        }
        contentEl.replaceChildren(fragment);
        contentEl.hidden = false;
    }

    function noticeNode(text) {
        return el('div', 'notice', text);
    }

    function escapeHtml(value) {
        return String(value === undefined || value === null ? '' : value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function clip(value, maxLength) {
        var text = String(value === undefined || value === null ? '' : value);
        if (text.length <= maxLength) return text;
        return text.slice(0, maxLength) + '…';
    }

    function clampInt(value, min, max, fallback) {
        var n = parseInt(value, 10);
        if (!isFinite(n)) n = fallback;
        return Math.max(min, Math.min(max, n));
    }

    function normalizeText(value) {
        return String(value === undefined || value === null ? '' : value)
            .replace(/\r\n?/g, '\n')
            .replace(/\f/g, '\n\n')
            .replace(/^\uFEFF/, '');
    }

    /**
     * Декодирование текстовых файлов: UTF-8 / UTF-16 (с BOM и без) / Windows-1251.
     * Возвращает текст и сведения о кодировке — они нужны, чтобы сохранить файл после правки
     * в той же кодировке (этап 12).
     */
    function decodeTextInfo(bytes) {
        if (!bytes || bytes.length === 0) return { text: '', encoding: 'utf-8', bom: false };

        if (bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) {
            return { text: new TextDecoder('utf-8').decode(bytes.subarray(3)), encoding: 'utf-8', bom: true };
        }
        if (bytes.length >= 2 && bytes[0] === 0xFF && bytes[1] === 0xFE) {
            return { text: new TextDecoder('utf-16le').decode(bytes.subarray(2)), encoding: 'utf-16le', bom: true };
        }
        if (bytes.length >= 2 && bytes[0] === 0xFE && bytes[1] === 0xFF) {
            return { text: new TextDecoder('utf-16be').decode(bytes.subarray(2)), encoding: 'utf-16be', bom: true };
        }

        try {
            return {
                text: new TextDecoder('utf-8', { fatal: true }).decode(bytes),
                encoding: 'utf-8',
                bom: false
            };
        } catch (_) {
            // Не UTF-8 — проверим UTF-16 без BOM, иначе считаем кодировку Windows-1251.
        }

        var sample = Math.min(bytes.length, 4096);
        var evenZeros = 0;
        var oddZeros = 0;
        for (var i = 0; i < sample; i++) {
            if (bytes[i] === 0) {
                if (i % 2 === 0) evenZeros++; else oddZeros++;
            }
        }
        if (sample > 8 && oddZeros > sample * 0.1 && evenZeros < sample * 0.02) {
            return { text: new TextDecoder('utf-16le').decode(bytes), encoding: 'utf-16le', bom: false };
        }
        if (sample > 8 && evenZeros > sample * 0.1 && oddZeros < sample * 0.02) {
            return { text: new TextDecoder('utf-16be').decode(bytes), encoding: 'utf-16be', bom: false };
        }

        try {
            return { text: new TextDecoder('windows-1251').decode(bytes), encoding: 'windows-1251', bom: false };
        } catch (_) {
            return { text: new TextDecoder('windows-1252').decode(bytes), encoding: 'windows-1252', bom: false };
        }
    }

    function decodeText(bytes) {
        return decodeTextInfo(bytes).text;
    }

    // Таблицы обратного соответствия для однобайтовых кодировок (символ → байт), строятся лениво.
    var singleByteEncodeMaps = {};

    function encodeSingleByte(text, label) {
        var map = singleByteEncodeMaps[label];
        if (!map) {
            map = new Map();
            var decoder = null;
            try { decoder = new TextDecoder(label); } catch (_) { decoder = null; }
            if (decoder) {
                for (var b = 0x80; b <= 0xFF; b++) {
                    var ch = decoder.decode(new Uint8Array([b]));
                    if (ch && ch !== '\uFFFD' && !map.has(ch)) map.set(ch, b);
                }
            }
            singleByteEncodeMaps[label] = map;
        }
        var out = new Uint8Array(text.length);
        var n = 0;
        for (var i = 0; i < text.length; i++) {
            var code = text.charCodeAt(i);
            if (code < 0x80) {
                out[n++] = code;
            } else if (map.has(text.charAt(i))) {
                out[n++] = map.get(text.charAt(i));
            } else {
                out[n++] = 0x3F; // '?' — символа нет в исходной кодировке
            }
        }
        return out.subarray(0, n);
    }

    /** Кодирует текст обратно в исходную кодировку файла (UTF-8 / UTF-16 / Windows-1251). */
    function encodeText(text, encoding, bom, eol) {
        var value = String(text === undefined || text === null ? '' : text).replace(/\r\n?/g, '\n');
        if (eol === '\r\n') value = value.replace(/\n/g, '\r\n');
        var body;
        var prefix = [];
        if (encoding === 'utf-16le' || encoding === 'utf-16be') {
            body = new Uint8Array(value.length * 2);
            for (var i = 0; i < value.length; i++) {
                var code = value.charCodeAt(i);
                if (encoding === 'utf-16le') {
                    body[i * 2] = code & 0xFF;
                    body[i * 2 + 1] = code >> 8;
                } else {
                    body[i * 2] = code >> 8;
                    body[i * 2 + 1] = code & 0xFF;
                }
            }
            if (bom) prefix = encoding === 'utf-16le' ? [0xFF, 0xFE] : [0xFE, 0xFF];
        } else if (encoding === 'windows-1251' || encoding === 'windows-1252') {
            body = encodeSingleByte(value, encoding);
        } else {
            body = new TextEncoder().encode(value);
            if (bom) prefix = [0xEF, 0xBB, 0xBF];
        }
        if (!prefix.length) return body;
        var out = new Uint8Array(prefix.length + body.length);
        out.set(prefix, 0);
        out.set(body, prefix.length);
        return out;
    }

    // ---------------------------------------------------------------------------------------------
    // Санитайзер HTML/SVG после сторонних движков
    // ---------------------------------------------------------------------------------------------

    var FORBIDDEN_TAGS = new Set([
        'script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'link', 'meta', 'base',
        'form', 'input', 'button', 'textarea', 'select', 'option', 'video', 'audio', 'source', 'track', 'dialog'
    ]);

    function isSafeResourceUrl(url) {
        var value = String(url || '').replace(/[\u0000-\u0020]+/g, '').toLowerCase();
        if (!value) return false;
        return value.charAt(0) === '#' || value.indexOf('data:') === 0 || value.indexOf('blob:') === 0;
    }

    function sanitizeCss(css) {
        return String(css || '')
            .replace(/@import[^;]*;?/gi, '')
            .replace(/expression\s*\([^)]*\)/gi, '')
            .replace(/url\s*\(\s*['"]?\s*(?:https?:|\/\/|javascript:|file:|content:)[^)]*\)/gi, 'none')
            .replace(/-moz-binding\s*:[^;]*;?/gi, '');
    }

    /** Удаляет активное содержимое (скрипты, обработчики, опасные ссылки) из уже построенного DOM. */
    function sanitizeDom(root) {
        var elements = Array.prototype.slice.call(root.querySelectorAll('*'));
        for (var i = 0; i < elements.length; i++) {
            var node = elements[i];
            if (!node.isConnected && !root.contains(node)) continue;
            var tag = (node.localName || node.tagName || '').toLowerCase();

            if (FORBIDDEN_TAGS.has(tag)) {
                node.remove();
                continue;
            }

            var attrs = Array.prototype.slice.call(node.attributes || []);
            for (var j = 0; j < attrs.length; j++) {
                var attr = attrs[j];
                var name = attr.name.toLowerCase();
                var value = attr.value || '';

                if (name.indexOf('on') === 0 || name === 'srcdoc' || name === 'srcset' || name === 'poster' ||
                    name === 'action' || name === 'formaction' || name === 'background' || name === 'ping') {
                    node.removeAttribute(attr.name);
                    continue;
                }

                if (name === 'href' || name === 'xlink:href' || name === 'src' || name === 'data') {
                    if (tag === 'a') {
                        // Переходы по ссылкам внутри просмотрщика не нужны.
                        node.removeAttribute(attr.name);
                    } else if (!isSafeResourceUrl(value)) {
                        node.removeAttribute(attr.name);
                    }
                    continue;
                }

                if (name === 'style') {
                    var cleaned = sanitizeCss(value);
                    if (cleaned !== value) node.setAttribute('style', cleaned);
                    continue;
                }
            }

            if (tag === 'style') {
                var cssText = node.textContent || '';
                var cleanedCss = sanitizeCss(cssText);
                if (cleanedCss !== cssText) node.textContent = cleanedCss;
            }
        }
    }

    /** Разбирает SVG-строку слайда в DOM-фрагмент и очищает его. */
    function sanitizedFragmentFromHtml(html) {
        var template = document.createElement('template');
        template.innerHTML = String(html || '');
        sanitizeDom(template.content);
        return template.content;
    }

    // ---------------------------------------------------------------------------------------------
    // Загрузка файла
    // ---------------------------------------------------------------------------------------------

    async function fetchDocument() {
        if (!fileName || fileName.indexOf('/') !== -1 || fileName.indexOf('\\') !== -1 || fileName.indexOf('..') !== -1) {
            throw userError('Некорректная ссылка на документ.');
        }
        var response;
        try {
            response = await fetch('/doc/' + encodeURIComponent(fileName), { cache: 'no-store' });
        } catch (_) {
            throw userError('Не удалось прочитать файл документа. Возможно, он был удалён.');
        }
        if (!response.ok) {
            throw userError('Файл документа не найден. Возможно, он был удалён из приложения.');
        }
        var buffer = await response.arrayBuffer();
        if (!buffer || buffer.byteLength === 0) {
            throw userError('Файл пуст.');
        }
        return buffer;
    }

    // ---------------------------------------------------------------------------------------------
    // DOCX / DOCM — docx-preview
    // ---------------------------------------------------------------------------------------------

    async function renderDocx(buffer) {
        if (!window.docx || typeof window.docx.renderAsync !== 'function') {
            throw userError('Не удалось загрузить модуль просмотра DOCX.');
        }
        buffer = await unlockOfficeBuffer(buffer, 'Документ защищён паролем');
        docxSourceBuffer = buffer;
        docSourceSize = buffer.byteLength || 0;
        setStatus('Готовим документ Word…');

        var host = el('div', 'docx-host');
        showContent(host);

        // Размер страницы и поля берём из документа (ignoreWidth/ignoreHeight: false):
        // иначе docx-preview переверстывает текст под узкий экран и меняет переносы строк,
        // выключку и обтекание рисунков. Подгонка под ширину экрана — в fitDocxPages().
        await window.docx.renderAsync(buffer, host, host, {
            className: 'docx',
            inWrapper: true,
            ignoreWidth: false,
            ignoreHeight: false,
            ignoreFonts: false,
            breakPages: true,
            // Разрывы — только явные (w:br type="page"): lastRenderedPageBreak от Word
            // после явного разрыва создаёт пустые страницы.
            ignoreLastRenderedPageBreak: true,
            experimental: false,
            trimXmlDeclaration: true,
            useBase64URL: true,
            renderChanges: false,
            renderHeaders: true,
            renderFooters: true,
            renderFootnotes: true,
            renderEndnotes: true,
            renderComments: false,
            debug: false
        });

        sanitizeDom(host);
        setupDocxFit(host);

        var hasContent = host.textContent.trim().length > 0 || host.querySelector('img, svg, table, canvas');
        if (!hasContent) {
            host.replaceChildren(el('div', 'paper', ''));
            host.firstChild.appendChild(el('p', 'sheet-empty', 'Документ не содержит отображаемого содержимого.'));
        }
    }

    // Текущий DOCX-хост для пересчёта масштаба при повороте экрана / изменении ширины.
    var docxFitHost = null;

    /** Подгоняет страницы DOCX под ширину экрана, сохраняя исходную ширину страницы. */
    function fitDocxPages(host) {
        if (!host || !host.isConnected) return;
        var pages = host.querySelectorAll('.docx-wrapper > section.docx');
        if (!pages.length) return;

        if (!host._docxBaseWidth) {
            for (var i = 0; i < pages.length; i++) pages[i].style.zoom = '';
            host._docxBaseWidth = pages[0].offsetWidth || 0;
        }
        var baseWidth = host._docxBaseWidth;
        if (!baseWidth) return;

        var wrapper = host.querySelector('.docx-wrapper');
        var wrapperStyle = wrapper ? window.getComputedStyle(wrapper) : null;
        var padding = wrapperStyle
            ? (parseFloat(wrapperStyle.paddingLeft) || 0) + (parseFloat(wrapperStyle.paddingRight) || 0)
            : 0;
        var available = (host.clientWidth || document.documentElement.clientWidth || 0) - padding;
        if (available <= 0) return;

        var scale = Math.min(1, Math.floor((available / baseWidth) * 10000) / 10000);
        for (var j = 0; j < pages.length; j++) {
            pages[j].style.zoom = String(scale);
        }
    }

    function setupDocxFit(host) {
        docxFitHost = host;
        fitDocxPages(host);
    }

    window.addEventListener('resize', function () {
        if (docxFitHost && docxFitHost.isConnected) {
            fitDocxPages(docxFitHost);
        } else {
            docxFitHost = null;
        }
    });

    // ---------------------------------------------------------------------------------------------
    // DOC (Word 97–2003) — @file-viewer/doc: форматированный текст, таблицы, изображения
    // ---------------------------------------------------------------------------------------------

    async function renderDoc(buffer) {
        if (!window.CheckDocLegacyDoc || typeof window.CheckDocLegacyDoc.render !== 'function') {
            throw userError('Не удалось загрузить модуль просмотра DOC.');
        }
        buffer = await unlockOfficeBuffer(buffer, 'Документ защищён паролем');
        setStatus('Готовим документ Word…');
        // Даём WebView перерисовать статус перед синхронным разбором большого файла.
        await new Promise(function (resolve) { setTimeout(resolve, 0); });

        var rendered;
        try {
            rendered = window.CheckDocLegacyDoc.render(buffer);
        } catch (error) {
            var raw = String((error && error.message) || error || '').toLowerCase();
            if (/encrypt|password|парол/.test(raw)) {
                throw userError('Не удалось снять защиту пароля. Откройте файл в другом приложении.');
            }
            throw userError('Не удалось открыть документ DOC: файл повреждён или имеет неподдерживаемый формат.');
        }
        if (!rendered || !rendered.html || !String(rendered.html).trim()) {
            throw userError('Документ не содержит отображаемого содержимого.');
        }

        var host = el('div', 'doc-legacy-host');
        showContent(host);
        window.CheckDocLegacyDoc.mount(host, rendered);
        // Оставляем только безопасную разметку: ссылки отключаются, скрипты и обработчики удаляются.
        sanitizeDom(host);

        var root = host.querySelector('.msdoc-root') || host;
        var hasContent = root.textContent.trim().length > 0 || root.querySelector('img, svg, table, canvas');
        if (!hasContent) {
            throw userError('Документ не содержит отображаемого содержимого.');
        }
        root.classList.add('doc-legacy-root');
    }

    // ---------------------------------------------------------------------------------------------
    // TXT
    // ---------------------------------------------------------------------------------------------

    function renderTxt(buffer) {
        setStatus('Читаем текст…');
        var sourceInfo = decodeTextInfo(new Uint8Array(buffer));
        currentTextInfo = {
            text: sourceInfo.text,
            encoding: sourceInfo.encoding,
            bom: sourceInfo.bom,
            eol: sourceInfo.text.indexOf('\r\n') >= 0 ? '\r\n' : '\n'
        };
        docSourceSize = buffer.byteLength || 0;
        var text = normalizeText(sourceInfo.text);
        var paper = el('div', 'paper');

        if (!text.trim()) {
            paper.appendChild(el('p', 'sheet-empty', 'Файл не содержит текста.'));
            showContent(paper);
            return;
        }

        paper.appendChild(el('pre', 'plain-text', text));
        showContent(paper);
    }

    // ---------------------------------------------------------------------------------------------
    // RTF — собственный лёгкий парсер
    // ---------------------------------------------------------------------------------------------

    var RTF_SKIP_DESTINATIONS = new Set([
        'fonttbl', 'colortbl', 'stylesheet', 'info', 'object', 'objdata', 'header', 'headerl',
        'headerr', 'headerf', 'footer', 'footerl', 'footerr', 'footerf', 'footnote', 'ftnsep', 'ftnsepc',
        'aftnsep', 'aftnsepc', 'aftncn', 'ftninfo', 'annotation', 'atnid', 'atnauthor', 'atnref', 'atntime',
        'atnicn', 'atnparent', 'listtable', 'listoverridetable', 'listpicture', 'listtext', 'pntext',
        'pnseclvl', 'pn', 'revtbl', 'rsidtbl', 'generator', 'xmlnstbl', 'themedata', 'colorschememapping',
        'latentstyles', 'datastore', 'mathpr', 'mmath', 'mmathpr', 'fldinst', 'filetbl', 'revfont', 'bkgnd',
        'shp', 'shpinst', 'shprslt', 'nonshppict', 'sp', 'sn', 'sv', 'operator', 'company', 'title', 'subject',
        'keywords', 'doccomm', 'creatim', 'revtim', 'printim', 'buptim', 'version', 'edmins', 'nofpages',
        'nofwords', 'nofchars', 'id', 'vern', 'pgdsctbl', 'oldcprops', 'oldpprops', 'oldbprops', 'olddprops',
        'oldiprops', 'oldasprops', 'blipuid', 'picprop', 'userprops', 'docvar', 'template', 'wgrffmtfilter',
        'fchars', 'lchars', 'dbch', 'loch', 'hich', 'listoverridetable', 'rsidtbl', 'objclass', 'objw', 'objh',
        'result', 'panose', 'falt', 'fname', 'fontemb', 'fontfile', 'file', 'fldtype', 'datafield', 'bkmkstart',
        'bkmkend', 'xe', 'tc', 'rxe', 'tcn'
    ]);

    function rtfCodepageLabel(codepage) {
        if (codepage === 65001) return 'utf-8';
        if (codepage === 866) return 'ibm866';
        if (codepage === 20866) return 'koi8-r';
        if (codepage === 21866) return 'koi8-u';
        if (codepage >= 1250 && codepage <= 1258) return 'windows-' + codepage;
        if (codepage === 874) return 'windows-874';
        if (codepage === 28591) return 'windows-1252';
        return 'windows-1252';
    }

    function bytesToBinaryString(bytes) {
        var chunks = [];
        var chunkSize = 0x8000;
        for (var i = 0; i < bytes.length; i += chunkSize) {
            chunks.push(String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize)));
        }
        return chunks.join('');
    }

    function parseRtfColors(src) {
        var colors = ['#000000'];
        var tableMatch = /\{\\colortbl\b([^{}]*)\}/.exec(src);
        if (!tableMatch) return colors;

        var hex = function (v) {
            var n = Math.max(0, Math.min(255, v | 0));
            return (n < 16 ? '0' : '') + n.toString(16);
        };
        var current = { red: 0, green: 0, blue: 0 };
        var re = /\\(red|green|blue)(\d+)|;/g;
        var match;
        while ((match = re.exec(tableMatch[1])) !== null) {
            if (match[0] === ';') {
                colors.push('#' + hex(current.red) + hex(current.green) + hex(current.blue));
                current = { red: 0, green: 0, blue: 0 };
            } else {
                current[match[1]] = parseInt(match[2], 10);
            }
        }
        return colors;
    }

    function parseRtf(bytes) {
        var src = bytesToBinaryString(bytes);
        var codepageMatch = /\\ansicpg(\d+)/i.exec(src);
        var codepage = codepageMatch ? parseInt(codepageMatch[1], 10) : 1252;
        var decoder;
        try {
            decoder = new TextDecoder(rtfCodepageLabel(codepage));
        } catch (_) {
            decoder = new TextDecoder('windows-1252');
        }
        var colors = parseRtfColors(src);

        var group = {
            skip: false, ignorable: false, bold: false, italic: false, underline: false,
            fontSize: 0, color: '', align: 'left', uc: 1
        };
        var stack = [];
        var html = '';
        var paragraphOpen = false;
        var inlineOpen = false;
        var inlineKey = '';
        var skipFallback = 0;
        var currentAlign = 'left';

        // Состояние таблицы (\trowd … \cell … \row) и картинки (\pict …).
        var tableOpen = false;
        var rowOpen = false;
        var cellOpen = false;
        var pict = null;
        // Ширины столбцов из \cellx (в twips): задаём пропорционально в процентах.
        var cellxList = [];
        var cellWidths = [];
        var cellIndex = 0;

        function computeCellWidths() {
            cellWidths = [];
            if (cellxList.length === 0) return;
            var prev = 0;
            var total = cellxList[cellxList.length - 1];
            if (!(total > 0)) return;
            for (var c = 0; c < cellxList.length; c++) {
                var diff = cellxList[c] - prev;
                prev = cellxList[c];
                cellWidths.push(diff > 0 ? Math.round((diff / total) * 1000) / 10 : 0);
            }
        }

        function closeInline() {
            if (inlineOpen) {
                html += '</span>';
                inlineOpen = false;
                inlineKey = '';
            }
        }

        function closeParagraphIfOpen() {
            if (paragraphOpen) {
                html += '</p>';
                paragraphOpen = false;
            }
        }

        function closeTableIfOpen() {
            if (!tableOpen) return;
            closeInline();
            closeParagraphIfOpen();
            if (rowOpen) {
                if (cellOpen) {
                    html += '</td>';
                    cellOpen = false;
                }
                html += '</tr>';
                rowOpen = false;
            }
            html += '</table>';
            tableOpen = false;
        }

        function openRowAndCellIfNeeded() {
            if (!tableOpen) return;
            if (!rowOpen) {
                html += '<tr>';
                rowOpen = true;
                cellIndex = 0;
            }
            if (!cellOpen) {
                if (cellWidths.length === 0 && cellxList.length > 0) computeCellWidths();
                var width = cellWidths[cellIndex];
                html += (width > 0 ? '<td style="width:' + width + '%">' : '<td>');
                cellOpen = true;
            }
        }

        function openParagraphIfNeeded() {
            if (paragraphOpen) return;
            if (tableOpen) openRowAndCellIfNeeded();
            currentAlign = group.align;
            paragraphOpen = true;
            html += currentAlign === 'left' ? '<p>' : '<p style="text-align:' + currentAlign + '">';
        }

        function handlePictWord(word, hasParam, param) {
            switch (word) {
                case 'pngblip':
                    pict.type = 'png';
                    break;
                case 'jpegblip':
                    pict.type = 'jpeg';
                    break;
                case 'emfblip':
                case 'wmetafile':
                case 'macpict':
                case 'dibitmap':
                case 'wbitmap':
                case 'pmmetafile':
                    if (!pict.type) pict.type = 'unsupported';
                    break;
                case 'picwgoal':
                    if (hasParam) pict.widthGoal = param;
                    break;
                case 'pichgoal':
                    if (hasParam) pict.heightGoal = param;
                    break;
                case 'picw':
                    if (hasParam) pict.widthPx = param;
                    break;
                case 'pich':
                    if (hasParam) pict.heightPx = param;
                    break;
                default:
                    // picprop, bliptag, picscalex и прочие служебные слова пропускаем.
                    break;
            }
        }

        function finishPict() {
            var info = pict;
            pict = null;
            if (!info || (info.type !== 'png' && info.type !== 'jpeg')) return;
            var hex = info.hex || '';
            // Максимум 16 МБ на один рисунок — защита от повреждённых файлов.
            if (hex.length < 16 || (hex.length % 2) !== 0 || hex.length > 32 * 1024 * 1024) return;

            var bytes = new Uint8Array(hex.length / 2);
            for (var b = 0; b < bytes.length; b++) {
                var value = parseInt(hex.substr(b * 2, 2), 16);
                if (isNaN(value)) return;
                bytes[b] = value;
            }
            var url;
            try {
                url = 'data:image/' + info.type + ';base64,' + window.btoa(bytesToBinaryString(bytes));
            } catch (_) {
                return;
            }
            var width = info.widthGoal > 0 ? Math.round(info.widthGoal / 15)
                : (info.widthPx > 0 ? Math.round(info.widthPx) : 0);
            if (width > 2000) width = 2000;
            if (width === 0 && info.heightGoal > 0) {
                // Ширину не задали — оценим по высоте и пропорциям не выйдет, оставим авто.
                width = 0;
            }

            if (tableOpen && !rowOpen) closeTableIfOpen();
            openParagraphIfNeeded();
            html += '<img class="rtf-image"' + (width > 0 ? ' style="width:' + width + 'px"' : '') +
                ' alt="" src="' + url + '">';
        }

        function ensureInline() {
            var styles = '';
            if (group.bold) styles += 'font-weight:700;';
            if (group.italic) styles += 'font-style:italic;';
            if (group.underline) styles += 'text-decoration:underline;';
            if (group.fontSize > 0) {
                var px = Math.max(9, Math.min(96, Math.round(group.fontSize * 0.6667)));
                styles += 'font-size:' + px + 'px;';
            }
            if (group.color) styles += 'color:' + group.color + ';';
            if (styles === inlineKey) return;
            closeInline();
            inlineKey = styles;
            if (styles) {
                html += '<span style="' + styles + '">';
                inlineOpen = true;
            }
        }

        function appendText(text) {
            if (!text || group.skip) return;
            if (tableOpen && !rowOpen) closeTableIfOpen();
            openParagraphIfNeeded();
            ensureInline();
            html += escapeHtml(text);
        }

        function appendDecodedByte(byte) {
            if (group.skip) return;
            var ch;
            if (byte < 128) {
                ch = String.fromCharCode(byte);
            } else {
                try {
                    ch = decoder.decode(Uint8Array.of(byte));
                } catch (_) {
                    ch = String.fromCharCode(byte);
                }
            }
            appendText(ch);
        }

        function endParagraph(forceBreak) {
            closeInline();
            if (paragraphOpen) {
                html += '</p>';
                paragraphOpen = false;
            } else if (forceBreak) {
                html += '<p><br></p>';
            }
        }

        function setAlign(align) {
            group.align = align;
            if (paragraphOpen && currentAlign !== align) {
                endParagraph(false);
            }
        }

        function processWord(word, hasParam, param) {
            switch (word) {
                case 'par':
                case 'sect':
                case 'page':
                    if (tableOpen && !rowOpen) {
                        // Пустой абзац сразу после \row — просто завершаем таблицу.
                        closeTableIfOpen();
                        break;
                    }
                    endParagraph(true);
                    break;
                case 'row':
                    if (tableOpen) {
                        closeInline();
                        closeParagraphIfOpen();
                        if (!rowOpen) {
                            html += '<tr>';
                            rowOpen = true;
                            cellIndex = 0;
                        }
                        if (cellOpen) {
                            html += '</td>';
                            cellOpen = false;
                            cellIndex++;
                        }
                        html += '</tr>';
                        rowOpen = false;
                        cellIndex = 0;
                    } else {
                        endParagraph(true);
                    }
                    break;
                case 'trowd':
                    if (!tableOpen) {
                        closeInline();
                        closeParagraphIfOpen();
                        html += '<table class="rtf-table">';
                        tableOpen = true;
                    }
                    if (rowOpen) {
                        // Предыдущая строка не закрылась \row — закрываем принудительно.
                        closeInline();
                        closeParagraphIfOpen();
                        if (cellOpen) {
                            html += '</td>';
                            cellOpen = false;
                        }
                        html += '</tr>';
                        rowOpen = false;
                    }
                    cellxList = [];
                    cellWidths = [];
                    cellIndex = 0;
                    html += '<tr>';
                    rowOpen = true;
                    break;
                case 'cell':
                    if (tableOpen) {
                        closeInline();
                        closeParagraphIfOpen();
                        openRowAndCellIfNeeded();
                        html += '</td>';
                        cellOpen = false;
                        cellIndex++;
                    } else {
                        appendText('  |  ');
                    }
                    break;
                case 'cellx':
                    if (tableOpen && hasParam && param > 0) cellxList.push(param);
                    break;
                case 'intbl':
                case 'shppict':
                case 'picprop':
                    // Служебные слова разметки таблиц и рисунков RTF.
                    break;
                case 'line':
                    closeInline();
                    openParagraphIfNeeded();
                    html += '<br>';
                    break;
                case 'tab':
                    appendText('\t');
                    break;
                case 'plain':
                    group.bold = false;
                    group.italic = false;
                    group.underline = false;
                    group.fontSize = 0;
                    group.color = '';
                    setAlign('left');
                    break;
                case 'pard':
                    setAlign('left');
                    break;
                case 'ql':
                    setAlign('left');
                    break;
                case 'qc':
                    setAlign('center');
                    break;
                case 'qr':
                    setAlign('right');
                    break;
                case 'qj':
                    setAlign('justify');
                    break;
                case 'b':
                    group.bold = !hasParam || param !== 0;
                    break;
                case 'i':
                    group.italic = !hasParam || param !== 0;
                    break;
                case 'ul':
                    group.underline = !hasParam || param !== 0;
                    break;
                case 'ulnone':
                    group.underline = false;
                    break;
                case 'fs':
                    if (hasParam) group.fontSize = param;
                    break;
                case 'cf':
                    if (hasParam) group.color = colors[param] || '';
                    break;
                case 'uc':
                    if (hasParam) group.uc = Math.max(0, Math.min(10, param));
                    break;
                case 'u':
                    if (hasParam) {
                        var code = param < 0 ? param + 65536 : param;
                        if (code > 0 && code <= 0xFFFF) appendText(String.fromCharCode(code));
                        skipFallback = Math.max(0, group.uc);
                    }
                    break;
                case 'emdash':
                    appendText('\u2014');
                    break;
                case 'endash':
                    appendText('\u2013');
                    break;
                case 'lquote':
                    appendText('\u2018');
                    break;
                case 'rquote':
                    appendText('\u2019');
                    break;
                case 'ldblquote':
                    appendText('\u201C');
                    break;
                case 'rdblquote':
                    appendText('\u201D');
                    break;
                case 'bullet':
                    appendText('\u2022');
                    break;
                default:
                    break;
            }
        }

        var i = 0;
        var length = src.length;
        while (i < length) {
            var ch = src.charAt(i);

            if (ch === '{') {
                stack.push({
                    skip: group.skip, ignorable: group.ignorable, bold: group.bold, italic: group.italic,
                    underline: group.underline, fontSize: group.fontSize, color: group.color,
                    align: group.align, uc: group.uc
                });
                i++;
                continue;
            }
            if (ch === '}') {
                if (pict && stack.length === pict.depth) finishPict();
                if (stack.length > 0) group = stack.pop();
                i++;
                skipFallback = 0;
                continue;
            }

            if (ch === '\\') {
                if (i + 1 >= length) { i++; break; }
                var next = src.charAt(i + 1);

                if (next === "'") {
                    var hex = src.substr(i + 2, 2);
                    if (/^[0-9a-fA-F]{2}$/.test(hex)) {
                        if (pict) {
                            i += 4;
                            continue;
                        }
                        if (!group.skip) {
                            if (skipFallback > 0) skipFallback--;
                            else appendDecodedByte(parseInt(hex, 16));
                        }
                        i += 4;
                        continue;
                    }
                    i += 2;
                    continue;
                }
                if (next === '*') {
                    group.skip = true;
                    group.ignorable = true;
                    i += 2;
                    continue;
                }
                if (next === '~') {
                    if (!group.skip) {
                        if (skipFallback > 0) skipFallback--; else appendText('\u00A0');
                    }
                    i += 2;
                    continue;
                }
                if (next === '-') {
                    if (skipFallback > 0) skipFallback--;
                    i += 2;
                    continue;
                }
                if (next === '_') {
                    if (!group.skip) {
                        if (skipFallback > 0) skipFallback--; else appendText('\u2011');
                    }
                    i += 2;
                    continue;
                }
                if (next === '\\' || next === '{' || next === '}') {
                    if (!group.skip) {
                        if (skipFallback > 0) skipFallback--; else appendText(next);
                    }
                    i += 2;
                    continue;
                }
                if (next === '\r' || next === '\n') {
                    i += 2;
                    if (next === '\r' && src.charAt(i) === '\n') i++;
                    skipFallback = 0;
                    if (!group.skip) endParagraph(true);
                    continue;
                }
                if (/[A-Za-z]/.test(next)) {
                    var j = i + 1;
                    while (j < length && /[A-Za-z]/.test(src.charAt(j))) j++;
                    var word = src.slice(i + 1, j).toLowerCase();
                    var k = j;
                    var sign = 1;
                    if (src.charAt(k) === '-') { sign = -1; k++; }
                    var digits = '';
                    while (k < length && src.charAt(k) >= '0' && src.charAt(k) <= '9') {
                        digits += src.charAt(k);
                        k++;
                    }
                    var hasParam = digits.length > 0;
                    var param = hasParam ? sign * parseInt(digits, 10) : 0;
                    if (src.charAt(k) === ' ') k++;
                    i = k;

                    if (word === 'bin') {
                        i = Math.min(length, i + Math.max(0, param));
                        skipFallback = 0;
                        continue;
                    }
                    if (pict && !group.skip) {
                        handlePictWord(word, hasParam, param);
                        continue;
                    }
                    if (group.skip) {
                        // {\*\shppict ...} — «необязательное» хранилище картинки: разбираем его,
                        // а не пропускаем, чтобы рисунки из Word отображались.
                        if (word === 'shppict' && group.ignorable) {
                            group.skip = false;
                            group.ignorable = false;
                        }
                        continue;
                    }
                    if (word === 'pict') {
                        pict = {
                            hex: '', type: '', widthGoal: 0, heightGoal: 0, widthPx: 0, heightPx: 0,
                            depth: stack.length
                        };
                        continue;
                    }
                    if (RTF_SKIP_DESTINATIONS.has(word)) {
                        group.skip = true;
                        skipFallback = 0;
                        continue;
                    }
                    processWord(word, hasParam, param);
                    continue;
                }
                i += 2;
                continue;
            }

            if (ch === '\r' || ch === '\n') {
                i++;
                continue;
            }
            if (group.skip) {
                i++;
                continue;
            }
            if (pict) {
                if (/[0-9a-fA-F]/.test(ch)) pict.hex += ch;
                i++;
                continue;
            }
            if (skipFallback > 0) {
                skipFallback--;
                i++;
                continue;
            }

            var code = ch.charCodeAt(0);
            if (code < 128) appendText(ch);
            else appendDecodedByte(code & 0xFF);
            i++;
        }

        closeTableIfOpen();
        endParagraph(false);
        return html;
    }

    function renderRtf(buffer) {
        setStatus('Читаем документ RTF…');
        var html = parseRtf(new Uint8Array(buffer));
        var paper = el('div', 'paper');
        var body = el('div', 'rtf-body');
        body.innerHTML = html;

        if (!body.textContent.trim() && !body.querySelector('br, img, table')) {
            body.appendChild(el('p', 'sheet-empty', 'Документ не содержит текста.'));
        }
        paper.appendChild(body);
        showContent(paper);
    }

    // ---------------------------------------------------------------------------------------------
    // ODT — базовый рендер через JSZip + XML
    // ---------------------------------------------------------------------------------------------

    var ODT_TEXT_NS = 'urn:oasis:names:tc:opendocument:xmlns:text:1.0';
    var ODT_TABLE_NS = 'urn:oasis:names:tc:opendocument:xmlns:table:1.0';
    var ODT_XLINK_NS = 'http://www.w3.org/1999/xlink';
    var ODT_BLOCK_TAGS = new Set(['h', 'p', 'list', 'table', 'section']);

    function odtAttr(node, qualifiedName, namespace) {
        var local = qualifiedName.indexOf(':') >= 0 ? qualifiedName.split(':')[1] : qualifiedName;
        var value = node.getAttributeNS(namespace, local);
        if (value !== null && value !== '') return value;
        value = node.getAttribute(qualifiedName);
        return value === null ? '' : value;
    }

    function odtImageMime(path) {
        var ext = String(path).toLowerCase().split('.').pop();
        switch (ext) {
            case 'png': return 'image/png';
            case 'jpg':
            case 'jpeg': return 'image/jpeg';
            case 'gif': return 'image/gif';
            case 'svg': return 'image/svg+xml';
            case 'webp': return 'image/webp';
            case 'bmp': return 'image/bmp';
            default: return 'application/octet-stream';
        }
    }

    async function renderOdt(buffer) {
        if (!window.JSZip) throw userError('Не удалось загрузить модуль просмотра ODT.');
        buffer = await unlockOdfBuffer(buffer, 'Документ защищён паролем');
        odtSourceBuffer = buffer;
        docSourceSize = buffer.byteLength || 0;
        setStatus('Готовим документ OpenDocument…');

        var zip;
        try {
            zip = await window.JSZip.loadAsync(buffer);
        } catch (_) {
            throw userError('Не удалось открыть ODT: файл повреждён.');
        }
        var contentEntry = zip.file('content.xml');
        if (!contentEntry) throw userError('В файле ODT не найден content.xml.');

        var xmlText = await contentEntry.async('string');
        var xmlDoc = new DOMParser().parseFromString(xmlText, 'application/xml');
        if (!xmlDoc || xmlDoc.getElementsByTagName('parsererror').length > 0) {
            throw userError('Не удалось разобрать содержимое ODT.');
        }

        var bodyEl = xmlDoc.getElementsByTagNameNS('*', 'body')[0] || null;
        var textRoot = null;
        if (bodyEl) {
            for (var b = 0; b < bodyEl.children.length; b++) {
                if (bodyEl.children[b].localName === 'text') {
                    textRoot = bodyEl.children[b];
                    break;
                }
            }
            if (!textRoot) textRoot = bodyEl;
        }
        if (!textRoot) throw userError('В ODT не найден текстовый документ.');

        // Типы списков из автоматических стилей: нумерованный или маркированный.
        var listStyleTypes = new Map();
        var allElements = Array.prototype.slice.call(xmlDoc.getElementsByTagName('*'));
        for (var s = 0; s < allElements.length; s++) {
            var styleEl = allElements[s];
            if (styleEl.localName !== 'list-style') continue;
            var styleName = styleEl.getAttributeNS('urn:oasis:names:tc:opendocument:xmlns:style:1.0', 'name') ||
                styleEl.getAttribute('style:name');
            if (!styleName) continue;
            var ordered = false;
            for (var c = 0; c < styleEl.children.length; c++) {
                if (styleEl.children[c].localName === 'list-level-style-number') { ordered = true; break; }
            }
            listStyleTypes.set(styleName, ordered);
        }

        // Изображения из архива: грузим все, что есть в документе. Ограничение только
        // на суммарный объём (96 МБ) — защита от исчерпания памяти на огромных файлах.
        var imageUrls = new Map();
        var hrefs = [];
        for (var im = 0; im < allElements.length; im++) {
            if (allElements[im].localName !== 'image') continue;
            var href = odtAttr(allElements[im], 'xlink:href', ODT_XLINK_NS);
            if (href && hrefs.indexOf(href) === -1) hrefs.push(href);
        }
        var imageBytes = 0;
        for (var h = 0; h < hrefs.length; h++) {
            if (imageBytes > 96 * 1024 * 1024) break;
            var hrefValue = hrefs[h];
            var clean = hrefValue.replace(/^\.\//, '');
            if (!clean || clean.indexOf('..') === 0 || clean.indexOf('/') === 0) continue;
            var entry = zip.file(clean);
            if (!entry) {
                try { entry = zip.file(decodeURIComponent(clean)); } catch (_) { entry = null; }
            }
            if (!entry || entry.dir) continue;
            try {
                var imageData = await entry.async('uint8array');
                if (!imageData || imageData.length === 0) continue;
                imageBytes += imageData.length;
                var blob = new Blob([imageData], { type: odtImageMime(clean) });
                imageUrls.set(hrefValue, URL.createObjectURL(blob));
            } catch (_) {
                // Повреждённая картинка не должна мешать показу текста.
            }
        }

        function renderInline(node) {
            var out = '';
            for (var n = 0; n < node.childNodes.length; n++) {
                var child = node.childNodes[n];
                if (child.nodeType === 3) {
                    out += escapeHtml(child.nodeValue);
                } else if (child.nodeType === 1) {
                    var name = child.localName;
                    if (name === 's') {
                        var count = clampInt(odtAttr(child, 'text:c', ODT_TEXT_NS), 1, 64, 1);
                        out += new Array(count + 1).join(' ');
                    } else if (name === 'tab') {
                        out += '\t';
                    } else if (name === 'line-break') {
                        out += '<br>';
                    } else if (name === 'span' || name === 'a' || name === 'ruby' || name === 'ruby-base' ||
                        name === 'meta' || name === 'meta-field' || name === 'frame') {
                        out += renderInline(child);
                    } else if (name === 'image') {
                        var href = odtAttr(child, 'xlink:href', ODT_XLINK_NS);
                        var url = imageUrls.get(href);
                        if (url) {
                            out += '<img src="' + escapeHtml(url) + '" alt="" loading="lazy">';
                        }
                    }
                    // Сноски, закладки, комментарии и прочие служебные элементы пропускаем.
                }
            }
            return out;
        }

        function renderBlocks(container) {
            var out = '';
            for (var n = 0; n < container.children.length; n++) {
                var child = container.children[n];
                var name = child.localName;
                if (name === 'h') {
                    var level = clampInt(odtAttr(child, 'text:outline-level', ODT_TEXT_NS), 1, 4, 1);
                    out += '<h' + level + '>' + renderInline(child) + '</h' + level + '>';
                } else if (name === 'p') {
                    var p = renderInline(child);
                    out += '<p>' + (p || '&nbsp;') + '</p>';
                } else if (name === 'list') {
                    out += renderList(child);
                } else if (name === 'table') {
                    out += renderTable(child);
                } else if (name === 'section' || name === 'index-body' || name === 'table-of-content') {
                    out += renderBlocks(child);
                }
                // soft-page-break и прочие элементы пропускаем.
            }
            return out;
        }

        function hasBlockChild(node) {
            for (var n = 0; n < node.children.length; n++) {
                if (ODT_BLOCK_TAGS.has(node.children[n].localName)) return true;
            }
            return false;
        }

        function renderList(listEl) {
            var styleName = odtAttr(listEl, 'text:style-name', ODT_TEXT_NS);
            var ordered = listStyleTypes.get(styleName) === true;
            var tag = ordered ? 'ol' : 'ul';
            var items = '';
            for (var n = 0; n < listEl.children.length; n++) {
                var child = listEl.children[n];
                if (child.localName !== 'list-item' && child.localName !== 'list-header') continue;
                var inner;
                if (hasBlockChild(child)) {
                    inner = renderBlocks(child);
                } else {
                    var inline = renderInline(child);
                    inner = inline ? '<p>' + inline + '</p>' : '<p>&nbsp;</p>';
                }
                items += '<li>' + inner + '</li>';
            }
            return '<' + tag + '>' + items + '</' + tag + '>';
        }

        function renderCellContent(cell) {
            if (hasBlockChild(cell)) {
                var blocks = renderBlocks(cell);
                if (blocks) return blocks;
            }
            var inline = renderInline(cell);
            return '<p>' + (inline || '&nbsp;') + '</p>';
        }

        function renderTable(tableEl) {
            var rows = [];
            (function collect(node) {
                for (var n = 0; n < node.children.length; n++) {
                    var child = node.children[n];
                    if (child.localName === 'table-row') rows.push(child);
                    else if (child.localName === 'table-header-rows' || child.localName === 'table-rows') collect(child);
                }
            })(tableEl);

            // Показываем таблицу целиком, без ограничения числа строк и столбцов.
            // LibreOffice нередко добивает строки сотнями пустых повторяющихся ячеек —
            // такие «хвосты» не разворачиваем, чтобы не раздувать DOM.
            var html = '<div class="odt-table-wrap"><table>';
            for (var r = 0; r < rows.length; r++) {
                var row = rows[r];
                var cells = [];
                var pendingEmpty = 0;
                for (var c = 0; c < row.children.length; c++) {
                    var cell = row.children[c];
                    if (cell.localName !== 'table-cell' && cell.localName !== 'covered-table-cell') continue;

                    var repeat = clampInt(odtAttr(cell, 'table:number-columns-repeated', ODT_TABLE_NS), 1, 1024, 1);
                    var span = clampInt(odtAttr(cell, 'table:number-columns-spanned', ODT_TABLE_NS), 1, 1024, 1);
                    var covered = cell.localName === 'covered-table-cell';
                    var content = covered ? '' : renderCellContent(cell);
                    var hasContent = content &&
                        (/<img|<table/i.test(content) ||
                            content.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, '').trim().length > 0);

                    if (!hasContent) {
                        pendingEmpty += repeat;
                        continue;
                    }
                    for (var e = 0; e < pendingEmpty; e++) cells.push('<td></td>');
                    pendingEmpty = 0;
                    for (var rep = 0; rep < repeat; rep++) {
                        if (rep === 0) {
                            cells.push('<td' + (span > 1 ? ' colspan="' + span + '"' : '') + '>' + content + '</td>');
                        } else {
                            cells.push('<td></td>');
                        }
                    }
                }
                html += '<tr>' + cells.join('') + '</tr>';
            }
            html += '</table></div>';
            return html;
        }

        var rendered = renderBlocks(textRoot);
        var paper = el('div', 'paper');
        var body = el('div', 'odt-body');
        if (rendered.trim()) {
            body.innerHTML = rendered;
        } else {
            body.appendChild(el('p', 'sheet-empty', 'Документ не содержит текста.'));
        }
        paper.appendChild(body);
        showContent(paper);
    }

    // ---------------------------------------------------------------------------------------------
    // ODP — @file-viewer/renderer-word (odp.js): слайды OpenDocument в SVG
    // ---------------------------------------------------------------------------------------------

    var odpUnmount = null;

    async function renderOdp(buffer) {
        if (!window.CheckDocOdp || typeof window.CheckDocOdp.render !== 'function') {
            throw userError('Не удалось загрузить модуль просмотра ODP.');
        }
        buffer = await unlockOdfBuffer(buffer, 'Презентация защищена паролем');
        setStatus('Готовим презентацию OpenDocument…');
        // Даём WebView перерисовать статус перед разбором архива.
        await new Promise(function (resolve) { setTimeout(resolve, 0); });

        var host = el('div', 'slides odp-slides');
        showContent(host);

        var rendered;
        try {
            rendered = await window.CheckDocOdp.render(buffer, host);
        } catch (error) {
            var raw = String((error && (error.message || error)) || '').toLowerCase();
            if (/password|encrypt|парол/.test(raw)) {
                throw userError('Не удалось снять защиту пароля. Откройте файл в другом приложении.');
            }
            throw userError('Не удалось открыть ODP: файл повреждён или не содержит слайдов.');
        }
        sanitizeDom(host);

        var pages = Array.prototype.slice.call(host.querySelectorAll('.odp-slide'));
        if (pages.length === 0) {
            throw userError('В презентации не найдено слайдов.');
        }
        for (var i = 0; i < pages.length; i++) {
            var caption = el('div', 'slide-caption', 'Слайд ' + (i + 1) + ' из ' + pages.length);
            pages[i].parentNode.insertBefore(caption, pages[i].nextSibling);
        }
        odpUnmount = (rendered && typeof rendered.unmount === 'function') ? rendered.unmount : null;
    }

    // ---------------------------------------------------------------------------------------------
    // PDF с паролем — pdf.js (обычные PDF открываются нативно через PdfRenderer)
    // ---------------------------------------------------------------------------------------------

    var pdfLoadingTask = null;

    function pdfErrorMessage(error) {
        var name = (error && error.name) || '';
        if (name === 'InvalidPDFException') return 'Файл PDF повреждён или имеет неподдерживаемый формат.';
        if (name === 'MissingPDFException') return 'Файл документа не найден.';
        if (/out of memory|allocation/i.test(String((error && error.message) || ''))) {
            return 'Файл слишком большой для просмотра на этом устройстве.';
        }
        return 'Не удалось открыть PDF. Возможно, файл повреждён или использует неподдерживаемую защиту.';
    }

    /** Показывает форму ввода пароля и ждёт отправки. Таймаут загрузки на это время снимается. */
    function askDocumentPassword(title, incorrect) {
        return new Promise(function (resolve) {
            callBridge('waitForInput');
            if (statusEl) statusEl.hidden = true;

            var gate = el('div', 'paper pdf-gate');
            gate.appendChild(el('div', 'pdf-gate-title', title || 'Файл защищён паролем'));
            gate.appendChild(el('p', 'pdf-gate-text',
                'Введите пароль, чтобы открыть документ. Пароль проверяется только на этом устройстве и никуда не отправляется.'));
            var form = el('form', 'pdf-gate-form');
            var input = document.createElement('input');
            input.type = 'password';
            input.className = 'pdf-gate-input';
            input.placeholder = 'Пароль';
            input.setAttribute('autocomplete', 'off');
            input.setAttribute('autocapitalize', 'off');
            input.setAttribute('spellcheck', 'false');
            input.setAttribute('aria-label', 'Пароль');
            var button = el('button', 'pdf-gate-button', 'Открыть');
            button.type = 'submit';
            form.appendChild(input);
            form.appendChild(button);
            gate.appendChild(form);

            var errorNode = el('div', 'pdf-gate-error', incorrect ? 'Неверный пароль. Попробуйте ещё раз.' : '');
            errorNode.setAttribute('role', 'alert');
            if (!incorrect) errorNode.hidden = true;
            gate.appendChild(errorNode);

            form.addEventListener('submit', function (event) {
                event.preventDefault();
                var value = input.value;
                if (!value) {
                    errorNode.hidden = false;
                    errorNode.textContent = 'Введите пароль.';
                    try { input.focus(); } catch (_) {}
                    return;
                }
                callBridge('working');
                resolve(value);
            });

            showContent(gate);
            setTimeout(function () {
                try { input.focus(); } catch (_) {}
            }, 60);
        });
    }

    // Пароль последнего успешно расшифрованного файла Office: нужен, чтобы сохранить
    // защиту паролем после внесения поправок (для DOCX/XLSX/PPTX).
    var officePassword = null;

    /**
     * Снимает защиту паролем с файлов MS Office / WPS (DOCX/DOCM, XLSX/XLSM/XLSB, PPTX/PPTM,
     * DOC, XLS, PPT) через officecrypto-tool. Незашифрованный буфер возвращается как есть.
     * Если файл зашифрован, показывает форму пароля и повторяет попытки до 20 раз.
     */
    async function unlockOfficeBuffer(buffer, title) {
        officePassword = null;
        var oc = window.CheckDocOfficeCrypto;
        if (!oc || typeof oc.isEncrypted !== 'function' || typeof oc.decrypt !== 'function') {
            return buffer;
        }
        var bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
        var encrypted = false;
        try {
            encrypted = oc.isEncrypted(bytes);
        } catch (_) {
            encrypted = false;
        }
        if (!encrypted) return buffer;

        setStatus('Файл защищён паролем…');
        var incorrect = false;
        for (var attempt = 0; attempt < 20; attempt++) {
            var password = await askDocumentPassword(title || 'Файл защищён паролем', incorrect);
            if (statusEl) statusEl.hidden = false;
            if (contentEl) contentEl.hidden = true;
            setStatus('Проверяем пароль…');
            // Даём WebView перерисовать статус перед синхронной проверкой пароля.
            await new Promise(function (resolve) { setTimeout(resolve, 20); });
            try {
                var decrypted = await oc.decrypt(bytes, password);
                officePassword = password;
                docProtected = true;
                var start = decrypted.byteOffset || 0;
                return decrypted.buffer.slice(start, start + decrypted.byteLength);
            } catch (error) {
                var raw = String((error && error.message) || error || '').toLowerCase();
                if (/incorrect|password|парол/.test(raw)) {
                    incorrect = true;
                    continue;
                }
                if (/unsupported/.test(raw)) {
                    throw userError('Файл защищён паролем, который не удаётся снять на этом устройстве. Откройте его в другом приложении.');
                }
                throw userError('Не удалось снять защиту пароля. Возможно, файл повреждён или использует неподдерживаемый тип шифрования.');
            }
        }
        throw userError('Не удалось открыть файл: превышено число попыток ввода пароля.');
    }

    /**
     * Снимает защиту паролем с документов OpenDocument (ODT/ODS/ODP: Blowfish CFB или AES-256-CBC).
     * Незашифрованный буфер возвращается как есть.
     */
    async function unlockOdfBuffer(buffer, title) {
        var oc = window.CheckDocOfficeCrypto;
        if (!oc || typeof oc.isOdfEncrypted !== 'function' || typeof oc.decryptOdf !== 'function') {
            return buffer;
        }
        var bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
        var encrypted = false;
        try {
            encrypted = await oc.isOdfEncrypted(bytes);
        } catch (_) {
            encrypted = false;
        }
        if (!encrypted) return buffer;

        setStatus('Файл защищён паролем…');
        var incorrect = false;
        for (var attempt = 0; attempt < 20; attempt++) {
            var password = await askDocumentPassword(title || 'Файл защищён паролем', incorrect);
            if (statusEl) statusEl.hidden = false;
            if (contentEl) contentEl.hidden = true;
            setStatus('Проверяем пароль…');
            await new Promise(function (resolve) { setTimeout(resolve, 20); });
            try {
                var decrypted = await oc.decryptOdf(bytes, password);
                docProtected = true;
                var start = decrypted.byteOffset || 0;
                return decrypted.buffer.slice(start, start + decrypted.byteLength);
            } catch (error) {
                var raw = String((error && error.message) || error || '').toLowerCase();
                if (/incorrect|password|парол/.test(raw)) {
                    incorrect = true;
                    continue;
                }
                if (/unsupported/.test(raw)) {
                    throw userError('Файл защищён паролем, который не удаётся снять на этом устройстве (используется неподдерживаемый способ шифрования). Откройте его в другом приложении.');
                }
                throw userError('Не удалось снять защиту пароля. Возможно, файл повреждён.');
            }
        }
        throw userError('Не удалось открыть файл: превышено число попыток ввода пароля.');
    }

    async function renderPdf(buffer) {
        var lib = window.pdfjsLib;
        if (!lib || typeof lib.getDocument !== 'function') {
            throw userError('Не удалось загрузить модуль просмотра PDF.');
        }
        try {
            lib.GlobalWorkerOptions.workerSrc = new URL('libs/pdf.worker.min.js', window.location.href).href;
        } catch (_) {
            // без workerSrc pdf.js попробует загрузить обработчик как обычный скрипт
        }

        var pdf = null;
        var password = null;
        for (var attempt = 0; attempt < 20 && !pdf; attempt++) {
            if (statusEl) statusEl.hidden = false;
            if (contentEl) contentEl.hidden = true;
            setStatus(attempt === 0 ? 'Открываем PDF…' : 'Проверяем пароль…');

            var copy = buffer.slice(0);
            var task = lib.getDocument({
                data: new Uint8Array(copy),
                password: password || undefined,
                standardFontDataUrl: new URL('libs/standard_fonts/', window.location.href).href,
                isEvalSupported: false,
                disableAutoFetch: false,
                disableStream: false
            });
            pdfLoadingTask = task;
            try {
                pdf = await task.promise;
            } catch (error) {
                if (error && error.name === 'PasswordException') {
                    var incorrect = error.code === 2;
                    try { await task.destroy(); } catch (_) {}
                    password = await askDocumentPassword('PDF защищён паролем', incorrect);
                    continue;
                }
                throw userError(pdfErrorMessage(error));
            }
        }
        if (!pdf) {
            throw userError('Не удалось открыть PDF: превышено число попыток ввода пароля.');
        }

        var total = pdf.numPages;
        if (!total || total < 1) throw userError('В PDF нет страниц.');

        var dpr = Math.min(window.devicePixelRatio || 1, 2);
        function computeWidth() {
            return Math.max(240, Math.min(contentEl.clientWidth || window.innerWidth || 360, 1400) - 20);
        }
        var width = computeWidth();

        var pagesHost = el('div', 'pdf-pages');
        pagesHost.appendChild(el('div', 'pdf-meta',
            'Страниц: ' + total + ' · масштабируйте страницу двумя пальцами'));
        showContent(pagesHost);
        if (statusEl) statusEl.hidden = false;
        setStatus('Отображаем страницы…');

        var firstPage = await pdf.getPage(1);
        var firstBase = firstPage.getViewport({ scale: 1 });
        firstPage.cleanup();

        var states = [];
        for (var p = 0; p < total; p++) {
            var section = el('section', 'slide pdf-page');
            var frame = el('div', 'slide-frame pdf-frame');
            frame.style.aspectRatio = firstBase.width + ' / ' + firstBase.height;
            frame.dataset.pageIndex = String(p);
            var canvas = document.createElement('canvas');
            canvas.className = 'pdf-canvas';
            frame.appendChild(canvas);
            section.appendChild(frame);
            section.appendChild(el('div', 'slide-caption', 'Страница ' + (p + 1) + ' из ' + total));
            pagesHost.appendChild(section);
            states.push({
                frame: frame, canvas: canvas, page: null,
                rendered: false, rendering: false, failed: false, visible: false
            });
        }

        var firstResolve, firstReject, firstFailed = false;
        var firstDone = new Promise(function (resolve, reject) {
            firstResolve = resolve;
            firstReject = reject;
        });

        function renderPage(index) {
            var state = states[index];
            if (!state || state.failed || state.rendered || state.rendering) return;
            state.rendering = true;
            var pagePromise = state.page ? Promise.resolve(state.page) : pdf.getPage(index + 1);
            pagePromise.then(function (page) {
                state.page = page;
                var base = page.getViewport({ scale: 1 });
                var viewport = page.getViewport({ scale: width / base.width });
                var pixelRatio = Math.min(dpr, 4096 / Math.max(viewport.width, viewport.height));
                var canvas = state.canvas;
                canvas.width = Math.max(1, Math.floor(viewport.width * pixelRatio));
                canvas.height = Math.max(1, Math.floor(viewport.height * pixelRatio));
                state.frame.style.aspectRatio = viewport.width + ' / ' + viewport.height;
                var ctx = canvas.getContext('2d', { alpha: false });
                if (!ctx) throw new Error('Canvas is not available');
                return page.render({
                    canvasContext: ctx,
                    viewport: viewport,
                    transform: pixelRatio !== 1 ? [pixelRatio, 0, 0, pixelRatio, 0, 0] : null
                }).promise.then(function () {
                    state.rendering = false;
                    state.rendered = true;
                    if (index === 0) firstResolve();
                });
            }).catch(function (error) {
                state.rendering = false;
                if (index === 0) {
                    if (!firstFailed) {
                        firstFailed = true;
                        firstReject(error);
                    }
                    return;
                }
                state.failed = true;
                state.canvas.width = 0;
                state.canvas.height = 0;
                try {
                    state.frame.replaceChildren(el('div', 'sheet-empty', 'Не удалось отобразить страницу.'));
                } catch (_) {}
            });
        }

        function releasePage(index) {
            var state = states[index];
            if (!state || !state.rendered || state.rendering) return;
            state.rendered = false;
            try {
                state.canvas.width = 0;
                state.canvas.height = 0;
            } catch (_) {}
            if (state.page) {
                try { state.page.cleanup(); } catch (_) {}
                state.page = null;
            }
        }

        var observer = null;
        if (typeof IntersectionObserver === 'function') {
            observer = new IntersectionObserver(function (entries) {
                for (var e = 0; e < entries.length; e++) {
                    var index = parseInt(entries[e].target.dataset.pageIndex, 10);
                    var state = states[index];
                    if (!state) continue;
                    state.visible = entries[e].isIntersecting;
                    if (state.visible) renderPage(index);
                    else releasePage(index);
                }
            }, { root: null, rootMargin: '700px 0px', threshold: 0 });
            for (var o = 0; o < states.length; o++) observer.observe(states[o].frame);
        } else {
            for (var s = 0; s < states.length; s++) renderPage(s);
        }

        // После поворота экрана пересчитываем ширину и перерисовываем видимые страницы.
        var resizeTimer = null;
        window.addEventListener('resize', function () {
            if (resizeTimer) clearTimeout(resizeTimer);
            resizeTimer = setTimeout(function () {
                var next = computeWidth();
                if (Math.abs(next - width) < 2) return;
                width = next;
                for (var k = 0; k < states.length; k++) {
                    if (states[k].rendered) releasePage(k);
                    if (states[k].visible) renderPage(k);
                }
            }, 200);
        });

        await firstDone;
    }

    // ---------------------------------------------------------------------------------------------
    // Таблицы: XLSX, XLSM, XLSB, XLS, ODS, CSV — SheetJS
    // ---------------------------------------------------------------------------------------------

    function cellText(cell, date1904) {
        if (!cell) return '';
        if (cell.t === 'z') return '';

        // Даты в числовом виде: формат Excel может быть разным, показываем привычно по-русски.
        if (cell.t === 'n' && typeof cell.v === 'number' && cell.z && window.XLSX.SSF &&
            window.XLSX.SSF.is_date(cell.z)) {
            try {
                var parts = window.XLSX.SSF.parse_date_code(cell.v, { date1904: !!date1904 });
                if (parts) {
                    var pad = function (n) { return (n < 10 ? '0' : '') + n; };
                    var fmt = String(cell.z).replace(/"[^"]*"/g, '').replace(/\\./g, '').replace(/\[[^\]]*\]/g, '');
                    var hasDate = /[yd]/i.test(fmt);
                    var hasTime = /[hs]/i.test(fmt);
                    var datePart = pad(parts.d) + '.' + pad(parts.m) + '.' + pad(parts.y);
                    var timePart = pad(parts.H) + ':' + pad(parts.M) + (parts.S ? ':' + pad(parts.S) : '');
                    if (hasDate && hasTime) return datePart + ' ' + timePart;
                    if (hasTime && !hasDate) return timePart;
                    return datePart;
                }
            } catch (_) {
                // Если формат даты нестандартный — попробуем отформатировать ниже.
            }
        }

        if (cell.t === 'b') return cell.v ? 'ИСТИНА' : 'ЛОЖЬ';
        if (cell.t === 'e') return cell.w ? String(cell.w) : String(cell.v === undefined ? '' : cell.v);

        var text = '';
        if (cell.w !== undefined && cell.w !== null && String(cell.w) !== '') {
            text = String(cell.w);
        } else if (cell.v !== undefined && cell.v !== null) {
            try {
                var formatted = window.XLSX.utils.format_cell(cell);
                if (formatted !== undefined && formatted !== null && String(formatted) !== '') text = String(formatted);
            } catch (_) {
                // fallback ниже
            }
            if (!text) text = String(cell.v);
        }
        // SheetJS форматирует числа всегда по-английски («4,198.80»). Для числовых ячеек
        // приводим запись к привычному русскому виду: «4 198,80».
        if (cell.t === 'n') text = localizeNumber(text);
        return text;
    }

    function localizeNumber(text) {
        if (!text || !/[.,]/.test(text)) return text;
        return text.replace(/,/g, '\u00A0').replace(/\./g, ',');
    }

    var SHEET_ROW_HEIGHT = 30;
    var SHEET_MIN_COL_WIDTH = 68;
    var SHEET_MAX_COL_WIDTH = 320;
    var SHEET_OVERSCAN_ROWS = 8;
    var SHEET_OVERSCAN_COLS = 2;

    /**
     * Лист целиком (без ограничения числа строк и столбцов). В DOM попадает только
     * видимое окно ячеек; остальное пространство занимают строки-распорки, поэтому
     * прокрутка остаётся плавной даже на листах в сотни тысяч строк.
     */
    function renderSheet(ws, workbook) {
        function emptySheet() {
            var node = document.createDocumentFragment();
            node.appendChild(el('div', 'sheet-empty', 'Лист пуст.'));
            return { node: node, refresh: function () {}, dispose: function () {} };
        }

        if (!ws || !ws['!ref']) return emptySheet();

        var range;
        try {
            range = window.XLSX.utils.decode_range(ws['!ref']);
        } catch (_) {
            range = null;
        }
        if (!range || range.e.r < range.s.r || range.e.c < range.s.c) return emptySheet();

        var XLSX = window.XLSX;
        var startRow = range.s.r;
        var startCol = range.s.c;
        var totalRows = range.e.r - startRow + 1;
        var totalCols = range.e.c - startCol + 1;
        var ROW_H = SHEET_ROW_HEIGHT;
        var date1904 = !!(workbook && workbook.Workbook && workbook.Workbook.WBProps &&
            workbook.Workbook.WBProps.date1904);

        function textAt(r, c) {
            var cell = ws[XLSX.utils.encode_cell({ r: r, c: c })];
            if (!cell) return '';
            var text = cellText(cell, date1904);
            if (text.length > MAX_CELL_CHARS) text = clip(text, MAX_CELL_CHARS);
            return text;
        }

        // Ширины столбцов оцениваются по выборке значений и запоминаются.
        var colWidths = new Array(totalCols);
        var prefix = new Array(totalCols + 1);
        prefix[0] = 0;
        var sampleRows = totalRows <= 60 ? totalRows : (totalCols > 512 ? 8 : 60);
        var rowStep = totalRows <= sampleRows ? 1 : Math.max(1, Math.floor(totalRows / sampleRows));

        function measureColumn(relCol) {
            var c = startCol + relCol;
            var maxLen = 0;
            for (var r = startRow; r <= range.e.r; r += rowStep) {
                var text = textAt(r, c);
                if (!text) continue;
                var firstLine = text.split('\n', 1)[0];
                var len = firstLine.length > 42 ? 42 : firstLine.length;
                if (len > maxLen) maxLen = len;
            }
            var width = Math.round(maxLen * 7.6 + 22);
            if (width < SHEET_MIN_COL_WIDTH) width = SHEET_MIN_COL_WIDTH;
            if (width > SHEET_MAX_COL_WIDTH) width = SHEET_MAX_COL_WIDTH;
            return width;
        }

        for (var pc = 0; pc < totalCols; pc++) {
            var measured = measureColumn(pc);
            colWidths[pc] = measured;
            prefix[pc + 1] = prefix[pc] + measured;
        }
        var totalWidth = prefix[totalCols];

        // Объединённые ячейки листа (нормализованные, без одиночных).
        var merges = [];
        var rawMerges = ws['!merges'] || [];
        for (var mi = 0; mi < rawMerges.length; mi++) {
            var raw = rawMerges[mi];
            if (!raw || !raw.s || !raw.e) continue;
            if (raw.e.r < startRow || raw.s.r > range.e.r || raw.e.c < startCol || raw.s.c > range.e.c) continue;
            if (raw.s.r === raw.e.r && raw.s.c === raw.e.c) continue;
            merges.push(raw);
        }

        var table = el('table', 'sheet-table sheet-virtual');
        var colgroup = document.createElement('colgroup');
        var tbody = document.createElement('tbody');
        table.appendChild(colgroup);
        table.appendChild(tbody);
        table.style.width = totalWidth + 'px';
        table.style.height = (totalRows * ROW_H) + 'px';

        var scroll = el('div', 'sheet-scroll sheet-virtual-scroll');
        scroll.appendChild(table);

        var win = { rFrom: -1, rTo: -1, cFrom: -1, cTo: -1 };

        function stickyTabsHeight() {
            var tabs = document.querySelector('.sheet-tabs');
            return tabs ? tabs.getBoundingClientRect().height : 0;
        }

        function computeRowWindow() {
            var rect = scroll.getBoundingClientRect();
            var tableTop = rect.top + window.scrollY;
            var sticky = stickyTabsHeight();
            var viewTop = window.scrollY + sticky - tableTop;
            var viewHeight = Math.max(200, window.innerHeight - sticky);
            var first = Math.floor(Math.max(0, viewTop) / ROW_H);
            if (first > totalRows - 1) first = totalRows - 1;
            var last = Math.ceil((viewTop + viewHeight) / ROW_H) - 1;
            if (last < first) last = first;
            var from = Math.max(0, first - SHEET_OVERSCAN_ROWS);
            var to = Math.min(totalRows - 1, last + SHEET_OVERSCAN_ROWS);
            return { from: from, to: to };
        }

        function computeColWindow() {
            var left = Math.max(0, scroll.scrollLeft);
            var viewWidth = Math.max(200, scroll.clientWidth || window.innerWidth - 16);
            var lo = 0, hi = totalCols - 1, first = totalCols - 1;
            while (lo <= hi) {
                var mid = (lo + hi) >> 1;
                if (prefix[mid + 1] > left) {
                    first = mid;
                    hi = mid - 1;
                } else {
                    lo = mid + 1;
                }
            }
            var last = first;
            while (last < totalCols - 1 && prefix[last + 1] < left + viewWidth) last++;
            var from = Math.max(0, first - SHEET_OVERSCAN_COLS);
            var to = Math.min(totalCols - 1, last + SHEET_OVERSCAN_COLS);
            return { from: from, to: to };
        }

        function buildWindow(force) {
            var rw = computeRowWindow();
            var cw = computeColWindow();
            if (!force && rw.from === win.rFrom && rw.to === win.rTo &&
                cw.from === win.cFrom && cw.to === win.cTo) {
                return;
            }
            win = { rFrom: rw.from, rTo: rw.to, cFrom: cw.from, cTo: cw.to };

            var firstRow = startRow + rw.from;
            var lastRow = startRow + rw.to;
            var firstCol = startCol + cw.from;
            var lastCol = startCol + cw.to;
            var visibleCols = cw.to - cw.from + 1;

            // Объединённые ячейки в пределах окна: якорь обрезается по границе окна,
            // чтобы таблица оставалась корректной при любой позиции прокрутки.
            var anchors = new Map();
            var covered = new Set();
            var cellKey = function (r, c) { return r + ':' + c; };
            for (var m = 0; m < merges.length; m++) {
                var merge = merges[m];
                if (merge.e.r < firstRow || merge.s.r > lastRow ||
                    merge.e.c < firstCol || merge.s.c > lastCol) continue;
                var r1 = Math.max(merge.s.r, firstRow);
                var r2 = Math.min(merge.e.r, lastRow);
                var c1 = Math.max(merge.s.c, firstCol);
                var c2 = Math.min(merge.e.c, lastCol);
                if (r1 > r2 || c1 > c2) continue;
                anchors.set(cellKey(r1, c1), {
                    rowSpan: r2 - r1 + 1,
                    colSpan: c2 - c1 + 1,
                    srcRow: merge.s.r,
                    srcCol: merge.s.c
                });
                for (var rr = r1; rr <= r2; rr++) {
                    for (var cc = c1; cc <= c2; cc++) {
                        if (rr === r1 && cc === c1) continue;
                        covered.add(cellKey(rr, cc));
                    }
                }
            }

            // colgroup: левый отступ + видимые столбцы + правый отступ.
            var colsFrag = document.createDocumentFragment();
            var leftGap = document.createElement('col');
            leftGap.style.width = prefix[cw.from] + 'px';
            colsFrag.appendChild(leftGap);
            for (var ci = cw.from; ci <= cw.to; ci++) {
                var colEl = document.createElement('col');
                colEl.style.width = colWidths[ci] + 'px';
                colsFrag.appendChild(colEl);
            }
            var rightGap = document.createElement('col');
            rightGap.style.width = (totalWidth - prefix[cw.to + 1]) + 'px';
            colsFrag.appendChild(rightGap);
            colgroup.replaceChildren(colsFrag);

            var rowsFrag = document.createDocumentFragment();
            var tableCols = visibleCols + 2;

            function appendSpacer(height) {
                if (height <= 0) return;
                var spacerRow = document.createElement('tr');
                spacerRow.className = 'sheet-spacer';
                spacerRow.setAttribute('aria-hidden', 'true');
                var spacerCell = document.createElement('td');
                spacerCell.colSpan = tableCols;
                spacerCell.style.height = height + 'px';
                spacerRow.appendChild(spacerCell);
                rowsFrag.appendChild(spacerRow);
            }

            appendSpacer(rw.from * ROW_H);

            for (var r = firstRow; r <= lastRow; r++) {
                var tr = document.createElement('tr');
                tr.className = 'sheet-row';
                var gapLeftTd = document.createElement('td');
                gapLeftTd.className = 'sheet-gap';
                tr.appendChild(gapLeftTd);

                for (var c = firstCol; c <= lastCol; c++) {
                    var key = cellKey(r, c);
                    if (covered.has(key)) continue;
                    var td = document.createElement('td');
                    var anchor = anchors.get(key);
                    if (anchor) {
                        if (anchor.rowSpan > 1) td.rowSpan = anchor.rowSpan;
                        if (anchor.colSpan > 1) td.colSpan = anchor.colSpan;
                    }
                    var srcRow = anchor ? anchor.srcRow : r;
                    var srcCol = anchor ? anchor.srcCol : c;
                    var text = textAt(srcRow, srcCol);
                    if (text) {
                        td.textContent = text;
                        if (text.length > 40) td.title = text;
                    }
                    if (editSession && editSession.kind === 'sheet') {
                        td.classList.add('sheet-editable');
                        (function (row, col) {
                            td.addEventListener('click', function () { openCellEditor(row, col); });
                        })(srcRow, srcCol);
                    }
                    tr.appendChild(td);
                }

                var gapRightTd = document.createElement('td');
                gapRightTd.className = 'sheet-gap';
                tr.appendChild(gapRightTd);
                rowsFrag.appendChild(tr);
            }

            appendSpacer((totalRows - 1 - rw.to) * ROW_H);
            tbody.replaceChildren(rowsFrag);
        }

        var scheduled = false;
        function scheduleBuild() {
            if (scheduled) return;
            scheduled = true;
            var run = function () {
                scheduled = false;
                buildWindow(false);
            };
            if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(run);
            else setTimeout(run, 16);
        }

        function onScroll() {
            scheduleBuild();
        }

        window.addEventListener('scroll', onScroll, { passive: true });
        scroll.addEventListener('scroll', onScroll, { passive: true });
        window.addEventListener('resize', onScroll);

        var disposed = false;
        function dispose() {
            if (disposed) return;
            disposed = true;
            window.removeEventListener('scroll', onScroll);
            scroll.removeEventListener('scroll', onScroll);
            window.removeEventListener('resize', onScroll);
        }

        return {
            node: scroll,
            refresh: function () { buildWindow(true); },
            dispose: dispose
        };
    }

    function renderWorkbook(workbook, preferredSheet) {
        // Снимаем обработчики прокрутки с предыдущего листа (важно при перерисовке после правки ячейки).
        if (disposeActiveSheet) {
            try { disposeActiveSheet(); } catch (_) {}
            disposeActiveSheet = null;
        }
        if (!workbook || !workbook.SheetNames || workbook.SheetNames.length === 0) {
            throw userError('В файле не найдено ни одного листа.');
        }
        var sheetNames = workbook.SheetNames.filter(function (name) {
            return workbook.Sheets && workbook.Sheets[name];
        });
        if (sheetNames.length === 0) {
            throw userError('В файле не найдено ни одного листа.');
        }

        var app = el('div', 'sheet-app');
        if (editSession && editSession.kind === 'sheet') {
            var sheetNotice = noticeNode('Нажмите на ячейку, чтобы изменить её значение. Формулы не изменяются и пересчитываются при открытии файла в Excel или LibreOffice Calc. При сохранении сложные элементы оформления (стили, диаграммы, макросы) могут быть упрощены.');
            sheetNotice.classList.add('sheet-edit-notice');
            app.appendChild(sheetNotice);
        }
        var tabs = el('div', 'sheet-tabs');
        var body = el('div', 'sheet-body');
        var buttons = new Map();
        var activeSheet = null;

        function selectSheet(name, scrollTabIntoView) {
            buttons.forEach(function (button, buttonName) {
                var active = buttonName === name;
                button.classList.toggle('active', active);
                button.setAttribute('aria-pressed', active ? 'true' : 'false');
                if (active && scrollTabIntoView && typeof button.scrollIntoView === 'function') {
                    try {
                        button.scrollIntoView({ block: 'nearest', inline: 'center' });
                    } catch (_) {
                        // старые WebView не поддерживают объект опций
                    }
                }
            });
            if (activeSheet && typeof activeSheet.dispose === 'function') activeSheet.dispose();
            currentSheetName = name;
            var sheet = renderSheet(workbook.Sheets[name], workbook);
            activeSheet = sheet;
            disposeActiveSheet = function () {
                if (activeSheet && typeof activeSheet.dispose === 'function') activeSheet.dispose();
                activeSheet = null;
            };
            body.replaceChildren(sheet.node);
            if (sheet.node && sheet.node.scrollLeft) sheet.node.scrollLeft = 0;
            sheet.refresh();
        }

        sheetNames.forEach(function (name) {
            var button = el('button', 'sheet-tab', name);
            button.type = 'button';
            button.title = name;
            button.setAttribute('aria-pressed', 'false');
            button.addEventListener('click', function () { selectSheet(name, true); });
            buttons.set(name, button);
            tabs.appendChild(button);
        });

        app.appendChild(tabs);
        app.appendChild(body);
        showContent(app);
        var firstSheet = preferredSheet && buttons.has(preferredSheet) ? preferredSheet : sheetNames[0];
        selectSheet(firstSheet, false);
    }

    async function renderSpreadsheet(buffer) {
        if (!window.XLSX) throw userError('Не удалось загрузить модуль просмотра таблиц.');
        buffer = await unlockOfficeBuffer(buffer, 'Таблица защищена паролем');
        buffer = await unlockOdfBuffer(buffer, 'Таблица защищена паролем');
        docSourceSize = buffer.byteLength || 0;
        setStatus('Готовим таблицу…');
        var workbook;
        try {
            workbook = window.XLSX.read(new Uint8Array(buffer), {
                type: 'array',
                cellDates: false,
                cellNF: true,
                cellText: true,
                cellHTML: false,
                dateNF: 'dd.mm.yyyy'
            });
        } catch (error) {
            throw userError(messageForError(error));
        }
        setStatus('Строим таблицу…');
        currentWorkbook = workbook;
        renderWorkbook(workbook, null);
    }

    async function renderCsv(buffer) {
        if (!window.XLSX) throw userError('Не удалось загрузить модуль просмотра таблиц.');
        setStatus('Готовим таблицу…');
        var sourceInfo = decodeTextInfo(new Uint8Array(buffer));
        currentTextInfo = {
            text: sourceInfo.text,
            encoding: sourceInfo.encoding,
            bom: sourceInfo.bom,
            eol: sourceInfo.text.indexOf('\r\n') >= 0 ? '\r\n' : '\n'
        };
        docSourceSize = buffer.byteLength || 0;
        var text = sourceInfo.text.replace(/^\uFEFF/, '');
        var workbook;
        try {
            workbook = window.XLSX.read(text, {
                type: 'string',
                cellDates: false,
                cellNF: true,
                cellText: true,
                cellHTML: false,
                dateNF: 'dd.mm.yyyy'
            });
        } catch (error) {
            throw userError(messageForError(error));
        }
        setStatus('Строим таблицу…');
        currentWorkbook = workbook;
        renderWorkbook(workbook, null);
    }

    // ---------------------------------------------------------------------------------------------
    // PPTX / PPTM / PPT — @web-ppt/core
    // ---------------------------------------------------------------------------------------------

    async function renderPresentation(buffer) {
        if (typeof window.renderPresentation !== 'function') {
            throw userError('Не удалось загрузить модуль просмотра презентаций.');
        }
        buffer = await unlockOfficeBuffer(buffer, 'Презентация защищена паролем');
        setStatus('Готовим слайды…');

        var result = await window.renderPresentation(buffer);
        if (!result || !Array.isArray(result.slides) || result.slides.length === 0) {
            throw userError('В презентации не найдено слайдов.');
        }

        var container = el('div', 'slides');
        var total = result.slides.length;
        for (var i = 0; i < total; i++) {
            var slide = el('section', 'slide');
            var frame = el('div', 'slide-frame');
            var svgString = result.slides[i];
            if (svgString) {
                var fragment = sanitizedFragmentFromHtml(svgString);
                if (fragment.childNodes.length > 0) frame.appendChild(fragment);
                else frame.appendChild(el('div', 'sheet-empty', 'Не удалось отобразить слайд.'));
            } else {
                frame.appendChild(el('div', 'sheet-empty', 'Пустой слайд.'));
            }
            slide.appendChild(frame);
            slide.appendChild(el('div', 'slide-caption', 'Слайд ' + (i + 1) + ' из ' + total));
            container.appendChild(slide);
        }
        showContent(container);
    }

    // ---------------------------------------------------------------------------------------------
    // Редактирование документов (этап 12): простые поправки текста и значений ячеек
    // ---------------------------------------------------------------------------------------------

    // Ограничения простого редактора: очень большие файлы в WebView править небезопасно.
    var EDIT_MAX_TEXT_CHARS = 2000000;
    var EDIT_MAX_SOURCE_BYTES = 25 * 1024 * 1024;
    var EDIT_MAX_SAVE_BYTES = 150 * 1024 * 1024;
    var EDIT_MAX_PARAGRAPHS = 4000;

    var DOCX_W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    var XML_NS = 'http://www.w3.org/XML/1998/namespace';
    var ODF_TEXT_NS = 'urn:oasis:names:tc:opendocument:xmlns:text:1.0';
    var ODF_OFFICE_NS = 'urn:oasis:names:tc:opendocument:xmlns:office:1.0';

    var docExt = (params.get('ext') || '').toLowerCase();
    var docProtected = false;        // документ открыт после ввода пароля — правка запрещена
    var docSourceSize = 0;           // размер исходного (уже расшифрованного) файла
    var docxSourceBuffer = null;     // исходный DOCX для правки абзацев
    var odtSourceBuffer = null;      // исходный ODT для правки абзацев
    var currentTextInfo = null;      // { text, encoding, bom, eol } для TXT/CSV
    var currentWorkbook = null;      // книга SheetJS для таблиц
    var currentSheetName = null;     // активный лист (возвращаемся на него после правки ячейки)
    var editSession = null;          // { kind, isDirty(), getPayload() }
    var editPreparing = false;       // идёт асинхронная подготовка редактора DOCX/ODT
    var savingEdit = false;
    var editUi = null;
    var sheetEditDirty = false;
    var cancelArmed = false;
    var cancelTimer = null;
    var disposeActiveSheet = null;

    /** Какой редактор подходит документу: text / docx / odt / sheet (или null — только просмотр). */
    function editKindForDocument() {
        var ext = docExt || (docType === 'sheet' ? 'xlsx' : docType);
        if (docType === 'txt' || docType === 'csv') return 'text';
        if (docType === 'docx' && ext === 'docx') return 'docx';
        if (docType === 'odt' && ext === 'odt') return 'odt';
        if (docType === 'sheet' && (ext === 'xlsx' || ext === 'xls' || ext === 'ods')) return 'sheet';
        return null;
    }

    function bytesToBase64(bytes) {
        var chunk = 0x8000;
        var parts = [];
        for (var i = 0; i < bytes.length; i += chunk) {
            var slice = bytes.subarray(i, Math.min(bytes.length, i + chunk));
            parts.push(String.fromCharCode.apply(null, slice));
        }
        return btoa(parts.join(''));
    }

    function showEditFlash(message) {
        var node = el('div', 'edit-flash', message);
        node.setAttribute('role', 'status');
        document.body.appendChild(node);
        setTimeout(function () {
            if (node.parentNode) node.parentNode.removeChild(node);
        }, 4200);
    }

    function ensureEditUi() {
        if (editUi) return editUi;
        var root = el('div', 'edit-top');
        root.id = 'editTop';
        root.hidden = true;
        var bar = el('div', 'edit-bar');
        var info = el('div', 'edit-bar-info');
        info.appendChild(el('div', 'edit-bar-title', 'Режим правки'));
        var sub = el('div', 'edit-bar-sub', '');
        info.appendChild(sub);
        var actions = el('div', 'edit-bar-actions');
        var cancelBtn = el('button', 'edit-btn edit-btn-cancel', 'Отмена');
        cancelBtn.type = 'button';
        var saveBtn = el('button', 'edit-btn edit-btn-save', 'Сохранить');
        saveBtn.type = 'button';
        actions.appendChild(cancelBtn);
        actions.appendChild(saveBtn);
        bar.appendChild(info);
        bar.appendChild(actions);
        var error = el('div', 'edit-error');
        error.hidden = true;
        error.setAttribute('role', 'alert');
        root.appendChild(bar);
        root.appendChild(error);
        document.body.insertBefore(root, document.body.firstChild);
        editUi = { root: root, sub: sub, cancelBtn: cancelBtn, saveBtn: saveBtn, error: error };
        cancelBtn.addEventListener('click', onCancelEdit);
        saveBtn.addEventListener('click', onSaveEdit);
        return editUi;
    }

    function syncEditTopHeight() {
        if (!editUi) return;
        var height = editUi.root.hidden ? 0 : editUi.root.offsetHeight;
        document.documentElement.style.setProperty('--edit-bar-height', height + 'px');
    }

    function showEditUi(subtitle) {
        var ui = ensureEditUi();
        ui.root.hidden = false;
        ui.sub.textContent = subtitle || '';
        ui.error.textContent = '';
        ui.error.hidden = true;
        document.body.classList.add('editing');
        resetCancelArm();
        syncEditTopHeight();
        setTimeout(syncEditTopHeight, 80);
    }

    function setEditError(message) {
        if (!editUi) return;
        editUi.error.textContent = message || '';
        editUi.error.hidden = !message;
        syncEditTopHeight();
    }

    function resetCancelArm() {
        cancelArmed = false;
        if (cancelTimer) {
            clearTimeout(cancelTimer);
            cancelTimer = null;
        }
        if (editUi) editUi.cancelBtn.textContent = 'Отмена';
    }

    function setEditSaving(on) {
        savingEdit = !!on;
        if (!editUi) return;
        editUi.saveBtn.disabled = !!on;
        editUi.cancelBtn.disabled = !!on;
        editUi.saveBtn.textContent = on ? 'Сохранение…' : 'Сохранить';
    }

    function onCancelEdit() {
        if (savingEdit) return;
        if (editSession && editSession.isDirty() && !cancelArmed) {
            // Случайное нажатие не должно терять правки: просим подтвердить повторным нажатием.
            cancelArmed = true;
            editUi.cancelBtn.textContent = 'Точно отменить?';
            cancelTimer = setTimeout(resetCancelArm, 3000);
            return;
        }
        editSession = null;
        editPreparing = false;
        // Просмотрщик перезагружается и показывает документ с диска без несохранённых правок.
        window.location.reload();
    }

    function onSaveEdit() {
        if (savingEdit || editPreparing || !editSession) return;
        resetCancelArm();
        if (!editSession.isDirty()) {
            setEditError('Изменения не внесены.');
            return;
        }
        setEditError('');
        setEditSaving(true);
        var session = editSession;
        Promise.resolve().then(function () {
            return session.getPayload();
        }).then(function (payload) {
            var bytes = payload && payload.bytes;
            if (!(bytes instanceof Uint8Array)) bytes = new Uint8Array(bytes || []);
            if (!bytes.length) throw new Error('получился пустой файл');
            if (bytes.length > EDIT_MAX_SAVE_BYTES) throw new Error('файл слишком большой');
            var base64 = bytesToBase64(bytes);
            var ext = (payload && payload.ext) || docExt || 'bin';
            if (bridge && typeof bridge.saveDocument === 'function') {
                // Приложение сохранит файл и перезагрузит просмотрщик; при ошибке вызовет onSaveResult(false, ...).
                bridge.saveDocument(base64, ext);
            } else {
                // Вне приложения (отладка в браузере): складываем результат для проверки.
                window.__cdPendingSave = { base64: base64, ext: ext, size: bytes.length };
                setEditSaving(false);
            }
        }).catch(function (error) {
            setEditSaving(false);
            setEditError('Не удалось сохранить: ' + String((error && error.message) || error || 'неизвестная ошибка'));
        });
    }

    /** Вызывается из приложения после попытки сохранения (истина — файл записан, просмотрщик перезагрузится). */
    function onSaveResult(ok, message) {
        if (!savingEdit) return;
        setEditSaving(false);
        if (ok) {
            if (!bridge || typeof bridge.saveDocument !== 'function') window.location.reload();
        } else {
            setEditError(message || 'Не удалось сохранить изменения.');
        }
    }

    function failEditStart(message) {
        editPreparing = false;
        editSession = null;
        setEditSaving(false);
        if (editUi) {
            editUi.root.hidden = true;
            editUi.error.hidden = true;
        }
        document.body.classList.remove('editing');
        showEditFlash(message || 'Не удалось открыть редактор.');
    }

    /** Вход в режим правки. Возвращает код результата для приложения (ok/busy/protected/toolarge/...). */
    function startEditing() {
        if (savingEdit || editPreparing || editSession) return 'busy';
        if (!readySent || failed) return 'not-ready';
        var kind = editKindForDocument();
        if (!kind) return 'unsupported';
        if (docProtected) return 'protected';
        if (kind === 'text') {
            if (!currentTextInfo) return 'not-ready';
            if (currentTextInfo.text.length > EDIT_MAX_TEXT_CHARS) return 'toolarge';
            openTextEditor();
            return 'ok';
        }
        if (!docSourceSize || docSourceSize > EDIT_MAX_SOURCE_BYTES) return 'toolarge';
        if (kind === 'sheet') {
            if (!currentWorkbook) return 'not-ready';
            return openSheetEditor() ? 'ok' : 'not-ready';
        }
        // DOCX/ODT: разбор архива асинхронный — редактор откроется сразу после подготовки.
        editPreparing = true;
        (kind === 'docx' ? openDocxEditor() : openOdtEditor()).catch(function (error) {
            failEditStart((error && error.userMessage) || 'Не удалось подготовить документ к редактированию.');
        });
        return 'ok';
    }

    // ---------- Текстовые файлы: TXT, CSV ----------

    function textEncodingLabel(info) {
        switch (info.encoding) {
            case 'windows-1251': return 'Windows-1251';
            case 'windows-1252': return 'Windows-1252';
            case 'utf-16le': return 'UTF-16 LE';
            case 'utf-16be': return 'UTF-16 BE';
            default: return 'UTF-8';
        }
    }

    function openTextEditor() {
        var info = currentTextInfo;
        var label = textEncodingLabel(info);
        var paper = el('div', 'paper edit-paper');
        paper.appendChild(el('div', 'edit-hint',
            'Исправьте текст и нажмите «Сохранить». Правки сохранятся в копию документа внутри CheckDoc, исходный файл на устройстве не изменится. Кодировка (' + label + ') и переводы строк сохраняются.'));
        var area = document.createElement('textarea');
        area.className = 'edit-textarea';
        area.spellcheck = false;
        area.setAttribute('autocapitalize', 'off');
        area.setAttribute('autocorrect', 'off');
        area.setAttribute('aria-label', 'Текст документа');
        // Textarea всегда хранит переводы строк как \n, поэтому исходный текст тоже приводим к \n;
        // исходные CRLF восстанавливаются при сохранении (info.eol).
        var initialText = String(info.text || '').replace(/\r\n?/g, '\n');
        area.value = initialText;
        paper.appendChild(area);

        editSession = {
            kind: 'text',
            isDirty: function () { return area.value !== initialText; },
            getPayload: async function () {
                return {
                    bytes: encodeText(area.value, info.encoding, info.bom, info.eol),
                    ext: docExt || docType
                };
            }
        };
        editPreparing = false;
        showContent(paper);
        showEditUi('Текст · ' + label);
        setTimeout(function () { try { area.focus(); } catch (_) {} }, 80);
    }

    // ---------- Абзацы: DOCX и ODT ----------

    function hasAncestorLocal(node, localName, stopAt) {
        var current = node.parentNode;
        while (current && current !== stopAt) {
            if (current.nodeType === 1 && current.localName === localName) return true;
            current = current.parentNode;
        }
        return false;
    }

    function normalizeParagraphText(value) {
        // Абзац в редакторе — одна строка: переносы вставляем как пробел.
        return String(value === undefined || value === null ? '' : value).replace(/\r\n?|\n/g, ' ');
    }

    function autoGrowTextarea(area) {
        area.style.height = 'auto';
        var height = Math.max(40, Math.min(area.scrollHeight + 4, 240));
        area.style.height = height + 'px';
    }

    /**
     * Общий редактор абзацев для DOCX/ODT: нумерованный список полей, по одному на абзац.
     * getPayload(values, paragraphs) получает новые тексты и должна вернуть { bytes, ext }.
     */
    function showParagraphEditor(paragraphs, hint, subtitle, getPayload) {
        var inputs = [];
        var paper = el('div', 'paper edit-paper');
        paper.appendChild(el('div', 'edit-hint', hint));
        var list = el('div', 'edit-paras');
        paragraphs.forEach(function (para, index) {
            var row = el('div', 'edit-para');
            row.appendChild(el('div', 'edit-para-num', String(index + 1)));
            var area = document.createElement('textarea');
            area.className = 'edit-para-input';
            area.rows = 1;
            area.spellcheck = false;
            area.value = para.initial;
            area.setAttribute('aria-label', 'Абзац ' + (index + 1));
            area.addEventListener('input', function () { autoGrowTextarea(area); });
            area.addEventListener('keydown', function (event) {
                if (event.key === 'Enter') {
                    event.preventDefault();
                    var next = inputs[index + 1];
                    if (next) next.focus();
                }
            });
            inputs.push(area);
            row.appendChild(area);
            list.appendChild(row);
        });
        paper.appendChild(list);

        editSession = {
            kind: 'paragraphs',
            isDirty: function () {
                for (var i = 0; i < paragraphs.length; i++) {
                    if (normalizeParagraphText(inputs[i].value) !== paragraphs[i].initial) return true;
                }
                return false;
            },
            getPayload: function () {
                var values = [];
                var changed = false;
                for (var i = 0; i < paragraphs.length; i++) {
                    var value = normalizeParagraphText(inputs[i].value);
                    values.push(value);
                    if (value !== paragraphs[i].initial) changed = true;
                }
                if (!changed) throw new Error('изменений нет');
                return getPayload(values, paragraphs);
            }
        };
        editPreparing = false;
        showContent(paper);
        showEditUi(subtitle);
        setTimeout(function () {
            for (var i = 0; i < inputs.length; i++) autoGrowTextarea(inputs[i]);
        }, 30);
    }

    var DOCX_EDIT_HINT = 'Исправьте текст абзацев и нажмите «Сохранить». Правки сохранятся в копию документа внутри CheckDoc. Оформление абзаца и шрифт первого фрагмента сохраняются; выделение отдельных слов, рисунки внутри изменённого абзаца и колонтитулы не правятся, добавлять и удалять абзацы нельзя.';

    function collectDocxParagraphs(xmlDoc) {
        var all = Array.prototype.slice.call(xmlDoc.getElementsByTagNameNS(DOCX_W_NS, 'p'));
        var list = [];
        for (var i = 0; i < all.length; i++) {
            var p = all[i];
            if (hasAncestorLocal(p, 'p', xmlDoc)) continue; // абзацы внутри надписей/текстовых полей не правим
            var textNodes = [];
            var ts = p.getElementsByTagNameNS(DOCX_W_NS, 't');
            for (var j = 0; j < ts.length; j++) {
                if (!hasAncestorLocal(ts[j], 'p', p)) textNodes.push(ts[j]);
            }
            var text = '';
            for (var k = 0; k < textNodes.length; k++) text += textNodes[k].textContent || '';
            if (!text.trim()) continue; // пустые абзацы в список не попадают
            list.push({ node: p, textNodes: textNodes, initial: text });
        }
        return list;
    }

    async function openDocxEditor() {
        if (!window.JSZip) throw userError('Не удалось загрузить модуль редактирования DOCX.');
        if (!docxSourceBuffer) throw userError('Документ ещё не готов к редактированию.');
        var zip;
        try {
            zip = await window.JSZip.loadAsync(docxSourceBuffer.slice(0));
        } catch (_) {
            throw userError('Не удалось открыть DOCX для редактирования.');
        }
        var entry = zip.file('word/document.xml');
        if (!entry) throw userError('В DOCX не найден основной текст документа.');
        var xmlText = await entry.async('string');
        var xmlDoc = new DOMParser().parseFromString(xmlText, 'application/xml');
        if (!xmlDoc || xmlDoc.getElementsByTagName('parsererror').length > 0) {
            throw userError('Не удалось разобрать текст DOCX.');
        }
        var paragraphs = collectDocxParagraphs(xmlDoc);
        if (!paragraphs.length) throw userError('В документе нет текста, который можно изменить.');
        if (paragraphs.length > EDIT_MAX_PARAGRAPHS) {
            throw userError('Слишком много абзацев для редактирования на этом устройстве.');
        }

        showParagraphEditor(paragraphs, DOCX_EDIT_HINT, 'Абзацы документа · ' + paragraphs.length + ' шт.', async function (values, items) {
            for (var i = 0; i < items.length; i++) {
                if (values[i] === items[i].initial) continue;
                var nodes = items[i].textNodes;
                if (!nodes.length) continue;
                nodes[0].textContent = values[i];
                // Сохраняем пробелы по краям и двойные пробелы (без xml:space Word их схлопывает).
                nodes[0].setAttributeNS(XML_NS, 'xml:space', 'preserve');
                for (var j = 1; j < nodes.length; j++) nodes[j].textContent = '';
            }
            var xml = new XMLSerializer().serializeToString(xmlDoc);
            if (xml.indexOf('<?xml') !== 0) {
                xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n' + xml;
            }
            zip.file('word/document.xml', xml);
            var out = await zip.generateAsync({
                type: 'uint8array',
                compression: 'DEFLATE',
                compressionOptions: { level: 6 }
            });
            return { bytes: out, ext: 'docx' };
        });
    }

    var ODT_EDIT_HINT = 'Исправьте текст абзацев и нажмите «Сохранить». Правки сохранятся в копию документа внутри CheckDoc. Оформление абзаца сохраняется; выделение и рисунки внутри изменённого абзаца не сохраняются, добавлять и удалять абзацы нельзя.';

    function odtInlineText(node) {
        var out = '';
        for (var i = 0; i < node.childNodes.length; i++) {
            var child = node.childNodes[i];
            if (child.nodeType === 3) {
                out += child.nodeValue || '';
            } else if (child.nodeType === 1) {
                var name = child.localName;
                if (name === 's') {
                    var count = parseInt(child.getAttributeNS(ODF_TEXT_NS, 'c') || child.getAttribute('text:c') || '1', 10);
                    if (!isFinite(count) || count < 1) count = 1;
                    out += new Array(Math.min(count, 200) + 1).join(' ');
                } else if (name === 'tab') {
                    out += '\t';
                } else if (name === 'line-break') {
                    out += ' ';
                } else if (name === 'note' || name === 'annotation' || name === 'bookmark' ||
                    name === 'bookmark-start' || name === 'bookmark-end') {
                    // Сноски, комментарии и закладки в текст абзаца не входят.
                } else {
                    out += odtInlineText(child);
                }
            }
        }
        return out;
    }

    function collectOdtParagraphs(xmlDoc) {
        var officeText = xmlDoc.getElementsByTagNameNS(ODF_OFFICE_NS, 'text')[0] || null;
        if (!officeText) return [];
        var candidates = [];
        var ps = officeText.getElementsByTagNameNS(ODF_TEXT_NS, 'p');
        var hs = officeText.getElementsByTagNameNS(ODF_TEXT_NS, 'h');
        for (var i = 0; i < ps.length; i++) candidates.push(ps[i]);
        for (var j = 0; j < hs.length; j++) candidates.push(hs[j]);
        // Заголовки и абзацы собираем в порядке следования в документе.
        candidates.sort(function (a, b) {
            if (a === b) return 0;
            var pos = a.compareDocumentPosition(b);
            if (pos & 4) return -1;
            if (pos & 2) return 1;
            return 0;
        });
        var list = [];
        for (var k = 0; k < candidates.length; k++) {
            var node = candidates[k];
            if (hasAncestorLocal(node, 'p', officeText) || hasAncestorLocal(node, 'h', officeText)) continue;
            if (hasAncestorLocal(node, 'annotation', officeText)) continue;
            var text = odtInlineText(node);
            if (!text.trim()) continue;
            list.push({ node: node, initial: text });
        }
        return list;
    }

    function fillOdtParagraph(p, text) {
        var doc = p.ownerDocument;
        // Прежнее содержимое абзаца заменяем новым текстом (рисунки и ссылки в нём не сохраняются).
        while (p.firstChild) p.removeChild(p.firstChild);
        // В ODF подряд идущие пробелы схлопываются, поэтому их серии кодируем элементами text:s.
        var parts = String(text).split(/( +)/);
        for (var i = 0; i < parts.length; i++) {
            var part = parts[i];
            if (!part) continue;
            if (/^ +$/.test(part)) {
                var space = doc.createElementNS(ODF_TEXT_NS, 'text:s');
                if (part.length > 1) space.setAttributeNS(ODF_TEXT_NS, 'text:c', String(part.length));
                p.appendChild(space);
            } else {
                p.appendChild(doc.createTextNode(part));
            }
        }
    }

    async function openOdtEditor() {
        if (!window.JSZip) throw userError('Не удалось загрузить модуль редактирования ODT.');
        if (!odtSourceBuffer) throw userError('Документ ещё не готов к редактированию.');
        var zip;
        try {
            zip = await window.JSZip.loadAsync(odtSourceBuffer.slice(0));
        } catch (_) {
            throw userError('Не удалось открыть ODT для редактирования.');
        }
        var entry = zip.file('content.xml');
        if (!entry) throw userError('В ODT не найден content.xml.');
        var xmlText = await entry.async('string');
        var xmlDoc = new DOMParser().parseFromString(xmlText, 'application/xml');
        if (!xmlDoc || xmlDoc.getElementsByTagName('parsererror').length > 0) {
            throw userError('Не удалось разобрать содержимое ODT.');
        }
        var paragraphs = collectOdtParagraphs(xmlDoc);
        if (!paragraphs.length) throw userError('В документе нет текста, который можно изменить.');
        if (paragraphs.length > EDIT_MAX_PARAGRAPHS) {
            throw userError('Слишком много абзацев для редактирования на этом устройстве.');
        }

        showParagraphEditor(paragraphs, ODT_EDIT_HINT, 'Абзацы документа · ' + paragraphs.length + ' шт.', async function (values, items) {
            for (var i = 0; i < items.length; i++) {
                if (values[i] !== items[i].initial) fillOdtParagraph(items[i].node, values[i]);
            }
            var xml = new XMLSerializer().serializeToString(xmlDoc);
            if (xml.indexOf('<?xml') !== 0) xml = '<?xml version="1.0" encoding="UTF-8"?>\n' + xml;
            zip.file('content.xml', xml);
            // mimetype в ODF должен идти первым и без сжатия — сохраняем его как STORE.
            var mimeEntry = zip.file('mimetype');
            if (mimeEntry) {
                var mimeText = await mimeEntry.async('string');
                zip.file('mimetype', mimeText, { compression: 'STORE' });
            }
            var out = await zip.generateAsync({
                type: 'uint8array',
                compression: 'DEFLATE',
                compressionOptions: { level: 6 }
            });
            return { bytes: out, ext: 'odt' };
        });
    }

    // ---------- Таблицы: XLSX, XLS, ODS (правка значений ячеек) ----------

    function editableCellText(cell, date1904) {
        if (!cell) return '';
        if (cell.f) return '=' + cell.f; // формулы показываем как есть, чтобы их можно было поправить
        return cellText(cell, date1904);
    }

    function parseSheetNumberInput(text) {
        var compact = String(text).replace(/[\s\u00A0\u202F]/g, '').replace(',', '.');
        if (!/^-?(?:0|[1-9]\d{0,14})(?:\.\d+)?$/.test(compact)) return null;
        var value = Number(compact);
        return isFinite(value) ? value : null;
    }

    /** Меняет значение ячейки книги. Возвращает true, если значение действительно изменилось. */
    function setSheetCell(workbook, sheetName, r, c, rawText) {
        var XLSX = window.XLSX;
        var ws = workbook.Sheets[sheetName];
        if (!ws) return false;
        var addr = XLSX.utils.encode_cell({ r: r, c: c });
        var date1904 = !!(workbook.Workbook && workbook.Workbook.WBProps && workbook.Workbook.WBProps.date1904);
        var oldText = editableCellText(ws[addr], date1904);
        if (rawText === oldText) return false;
        // Ячейки с формулами в простом редакторе не меняем: иначе формула превратилась бы в текст.
        if (ws[addr] && ws[addr].f) return false;

        if (rawText === '') {
            delete ws[addr];
        } else {
            var number = parseSheetNumberInput(rawText);
            // Новая ячейка без w/h: форматирование прежнего значения (даты, валюты) не переносится.
            ws[addr] = number !== null ? { t: 'n', v: number } : { t: 's', v: rawText };
        }

        // Если ячейка за пределами диапазона листа — расширяем его.
        if (!ws['!ref']) {
            ws['!ref'] = addr;
        } else {
            var range = null;
            try { range = XLSX.utils.decode_range(ws['!ref']); } catch (_) { range = null; }
            if (!range) {
                ws['!ref'] = addr;
            } else {
                if (r < range.s.r) range.s.r = r;
                if (r > range.e.r) range.e.r = r;
                if (c < range.s.c) range.s.c = c;
                if (c > range.e.c) range.e.c = c;
                ws['!ref'] = XLSX.utils.encode_range(range);
            }
        }
        return true;
    }

    function closeCellEditor() {
        var panel = document.querySelector('.cell-editor');
        if (panel && panel.parentNode) panel.parentNode.removeChild(panel);
    }

    function openCellEditor(r, c) {
        if (savingEdit || editPreparing) return;
        if (!editSession || editSession.kind !== 'sheet' || !currentWorkbook || !currentSheetName) return;
        var XLSX = window.XLSX;
        var ws = currentWorkbook.Sheets[currentSheetName];
        if (!ws || !ws['!ref']) return;
        closeCellEditor();

        var addr = XLSX.utils.encode_cell({ r: r, c: c });
        var date1904 = !!(currentWorkbook.Workbook && currentWorkbook.Workbook.WBProps && currentWorkbook.Workbook.WBProps.date1904);
        var cell = ws[addr];
        var isFormula = !!(cell && cell.f);
        var initial = editableCellText(cell, date1904);

        var panel = el('div', 'cell-editor');
        panel.setAttribute('role', 'dialog');
        panel.setAttribute('aria-label', 'Изменение ячейки ' + addr);
        var head = el('div', 'cell-editor-head');
        var headTitle = 'Ячейка ' + addr + ' · ' + (isFormula ? 'формула' : 'лист «' + currentSheetName + '»');
        head.appendChild(el('div', 'cell-editor-title', headTitle));
        var closeBtn = el('button', 'cell-editor-close', '✕');
        closeBtn.type = 'button';
        closeBtn.setAttribute('aria-label', 'Закрыть');
        head.appendChild(closeBtn);
        panel.appendChild(head);

        var form = el('form', 'cell-editor-form');
        if (isFormula) {
            // Формулы не редактируем: показываем их как справку, чтобы не испортить вычисления.
            panel.appendChild(el('div', 'cell-editor-note',
                'Формулы в простом редакторе не изменяются. Измените значения ячеек — формула пересчитается при открытии файла в Excel или LibreOffice Calc.'));
        }
        var input = document.createElement('input');
        input.type = 'text';
        input.className = 'cell-editor-input';
        input.value = initial;
        input.placeholder = 'Значение ячейки (пусто — очистить)';
        input.setAttribute('autocomplete', 'off');
        input.setAttribute('autocapitalize', 'off');
        input.setAttribute('spellcheck', 'false');
        input.setAttribute('aria-label', 'Значение ячейки ' + addr);
        if (isFormula) {
            input.readOnly = true;
            input.setAttribute('aria-readonly', 'true');
        }
        var actions = el('div', 'cell-editor-actions');
        var cancelBtn = el('button', 'edit-btn edit-btn-cancel', isFormula ? 'Закрыть' : 'Отмена');
        cancelBtn.type = 'button';
        var applyBtn = el('button', 'edit-btn edit-btn-save', 'Применить');
        applyBtn.type = 'submit';
        if (isFormula) applyBtn.hidden = true;
        actions.appendChild(cancelBtn);
        actions.appendChild(applyBtn);
        form.appendChild(input);
        form.appendChild(actions);
        panel.appendChild(form);
        document.body.appendChild(panel);

        function onKey(event) {
            if (event.key === 'Escape') close();
        }
        function close() {
            document.removeEventListener('keydown', onKey);
            if (panel.parentNode) panel.parentNode.removeChild(panel);
        }
        closeBtn.addEventListener('click', close);
        cancelBtn.addEventListener('click', close);
        document.addEventListener('keydown', onKey);
        form.addEventListener('submit', function (event) {
            event.preventDefault();
            if (isFormula) return;
            var changed = setSheetCell(currentWorkbook, currentSheetName, r, c, input.value);
            close();
            if (!changed) return;
            sheetEditDirty = true;
            // Перерисовываем лист (ширины столбцов и диапазон могли измениться), сохраняя прокрутку.
            var sheetName = currentSheetName;
            var oldScrollX = window.scrollX;
            var oldScrollY = window.scrollY;
            var oldLeft = 0;
            var oldScrollEl = document.querySelector('.sheet-scroll');
            if (oldScrollEl) oldLeft = oldScrollEl.scrollLeft;
            renderWorkbook(currentWorkbook, sheetName);
            var restore = function () {
                window.scrollTo(oldScrollX, oldScrollY);
                var nextScrollEl = document.querySelector('.sheet-scroll');
                if (nextScrollEl) nextScrollEl.scrollLeft = oldLeft;
            };
            if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(restore);
            else setTimeout(restore, 16);
        });
        setTimeout(function () {
            try { input.focus(); input.select(); } catch (_) {}
        }, 60);
    }

    /**
     * SheetJS не пишет <calcPr fullCalcOnLoad="1"/> в xlsx, поэтому после правки ячеек
     * формулы в Excel показывали бы старые сохранённые значения. Добавляем флаг пересчёта.
     */
    async function forceXlsxRecalc(bytes) {
        try {
            if (!window.JSZip) return bytes;
            var zip = await window.JSZip.loadAsync(bytes);
            var wbFile = zip.file('xl/workbook.xml');
            if (!wbFile) return bytes;
            var xml = await wbFile.async('string');
            if (/<calcPr\b/.test(xml)) {
                xml = xml.replace(/<calcPr\b[^>]*?\/?>/, function (tag) {
                    if (/fullCalcOnLoad=/.test(tag)) {
                        return tag.replace(/fullCalcOnLoad="[^"]*"/, 'fullCalcOnLoad="1"');
                    }
                    return tag.replace(/\s*\/?>$/, ' fullCalcOnLoad="1">');
                });
            } else {
                var calc = '<calcPr calcId="191029" fullCalcOnLoad="1"/>';
                if (xml.indexOf('<extLst') >= 0) xml = xml.replace('<extLst', calc + '<extLst');
                else xml = xml.replace('</workbook>', calc + '</workbook>');
            }
            zip.file('xl/workbook.xml', xml);
            return await zip.generateAsync({
                type: 'uint8array',
                compression: 'DEFLATE',
                compressionOptions: { level: 6 }
            });
        } catch (_) {
            return bytes;
        }
    }

    /**
     * ODF требует, чтобы mimetype был первой записью архива и без сжатия.
     * Упаковщик SheetJS это не гарантирует, поэтому пересобираем архив ODS через JSZip.
     */
    async function normalizeOdsZip(bytes) {
        try {
            if (!window.JSZip) return bytes;
            var src = await window.JSZip.loadAsync(bytes);
            var mimeEntry = src.file('mimetype');
            if (!mimeEntry) return bytes;
            var mimeText = await mimeEntry.async('string');
            var out = new window.JSZip();
            out.file('mimetype', mimeText, { compression: 'STORE' });
            var names = Object.keys(src.files);
            for (var i = 0; i < names.length; i++) {
                var name = names[i];
                var entry = src.files[name];
                if (name === 'mimetype' || entry.dir) continue;
                var data = await entry.async('uint8array');
                out.file(name, data, { binary: true });
            }
            return await out.generateAsync({
                type: 'uint8array',
                compression: 'DEFLATE',
                compressionOptions: { level: 6 }
            });
        } catch (_) {
            return bytes;
        }
    }

    function openSheetEditor() {
        if (!currentWorkbook) return false;
        sheetEditDirty = false;
        editSession = {
            kind: 'sheet',
            isDirty: function () { return sheetEditDirty; },
            getPayload: async function () {
                var ext = docExt || 'xlsx';
                var bookType = ext === 'xls' ? 'biff8' : (ext === 'ods' ? 'ods' : 'xlsx');
                var out = window.XLSX.write(currentWorkbook, { bookType: bookType, type: 'array' });
                var bytes = out instanceof Uint8Array ? out : new Uint8Array(out);
                if (ext === 'xlsx') bytes = await forceXlsxRecalc(bytes);
                if (ext === 'ods') bytes = await normalizeOdsZip(bytes);
                return { bytes: bytes, ext: ext };
            }
        };
        editPreparing = false;
        renderWorkbook(currentWorkbook, currentSheetName);
        showEditUi('Нажмите на ячейку, чтобы изменить её значение');
        return true;
    }

    window.CheckDocEditor = {
        start: startEditing,
        onSaveResult: onSaveResult,
        isEditing: function () { return !!(editSession || editPreparing); }
    };

    // ---------------------------------------------------------------------------------------------
    // Точка входа
    // ---------------------------------------------------------------------------------------------

    async function main() {
        contentEl.hidden = false;
        setStatus('Открываем документ…');

        if (!docType) {
            throw userError('Не указан тип документа.');
        }

        var buffer = await fetchDocument();

        switch (docType) {
            case 'docx':
                await renderDocx(buffer);
                break;
            case 'sheet':
                await renderSpreadsheet(buffer);
                break;
            case 'csv':
                await renderCsv(buffer);
                break;
            case 'pptx':
                await renderPresentation(buffer);
                break;
            case 'doc':
                await renderDoc(buffer);
                break;
            case 'txt':
                renderTxt(buffer);
                break;
            case 'rtf':
                renderRtf(buffer);
                break;
            case 'odt':
                await renderOdt(buffer);
                break;
            case 'odp':
                await renderOdp(buffer);
                break;
            case 'pdf':
                await renderPdf(buffer);
                break;
            default:
                throw userError('Этот формат пока нельзя посмотреть в приложении.');
        }

        notifyReady();
    }

    function start() {
        main().catch(function (error) {
            console.error('CheckDoc viewer:', error);
            fail(error);
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', start);
    } else {
        start();
    }
})();

const SIZE = 4096;
const GRID_BYTES = SIZE * SIZE * 4;

const canvas = document.getElementById("canvas");
const ctx = canvas.getContext("2d");
ctx.imageSmoothingEnabled = false;

const off = document.createElement("canvas");
off.width = SIZE;
off.height = SIZE;

const offCtx = off.getContext("2d");
offCtx.imageSmoothingEnabled = false;

const freezeBtn = document.getElementById("freezeBtn");

let needsRender = true;

const keys = {};

function resize() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    needsRender = true;
}

window.addEventListener("resize", resize);
resize();

const imageData = ctx.createImageData(SIZE, SIZE);
const pixels = imageData.data;
const pixels32 = new Uint32Array(pixels.buffer);

const grid = new Uint32Array(SIZE * SIZE);

let gridBuffer = new ArrayBuffer(GRID_BYTES);
let gridView = new Uint8Array(gridBuffer);

const colors = [
    "#ffffff", "#dddddd", "#aaaaaa", "#666666", "#222222", "#000000",
    "#ff0000", "#700000", "#ff6000", "#ff9000", "#ffff00",
    "#ffff80", "#b0ff00", "#00ff00", "#007000", "#a0f0a0", "#00ffb0",
    "#00ffff", "#00a0ff", "#acdbff", "#0000ff", "#000070",
    "#7000ff", "#8000d0", "#cd97ef", "#ff00ff", "#ff0080",
    "#f7e1c5", "#caaa81", "#98713e", "#5b390e", "#492403"
];

const colorPacked = colors.map(c => {
    const r = parseInt(c.slice(1, 3), 16);
    const g = parseInt(c.slice(3, 5), 16);
    const b = parseInt(c.slice(5, 7), 16);

    return (r) | (g << 8) | (b << 16) | (255 << 24);
});

let selectedColor = parseInt(localStorage.getItem("selectedColor")) || 0;

const paletteDiv = document.getElementById("palette");

const selectSound = new Audio("select.mp3");
selectSound.preload = "auto";

const placeSound = new Audio("place.mp3");
placeSound.preload = "auto";

const colorButtons = [];

function selectColor(index) {
    selectedColor = index;

    for (const b of colorButtons) {
        b.classList.remove("selected");
    }

    colorButtons[index].classList.add("selected");

    const s = selectSound.cloneNode();
    s.play();

    localStorage.setItem("selectedColor", index.toString())

    needsRender = true;
}

colors.forEach((c, i) => {
    const btn = document.createElement("button");
    btn.style.background = c;

    btn.onclick = () => {
        selectColor(i);
    };

    paletteDiv.appendChild(btn);
    colorButtons.push(btn);
});

colorButtons[selectedColor].classList.add("selected");

const camera = {
    x: 0,
    y: 0,
    zoom: 8
};

camera.x = SIZE / 2 - (canvas.width / camera.zoom) / 2;
camera.y = SIZE / 2 - (canvas.height / camera.zoom) / 2;

function saveView() {
    localStorage.setItem("view", JSON.stringify({
        x: Math.max(Math.min(camera.x, SIZE * 2), -SIZE),
        y: Math.max(Math.min(camera.y, SIZE * 2), -SIZE),
        zoom: Math.max(Math.min(camera.zoom, 512), 0.1)
    }));
}

function loadView() {
    const saved = localStorage.getItem("view");
    if (!saved) return;

    try {
        const { x, y, zoom } = JSON.parse(saved);

        if (
            typeof x === "number" &&
            typeof y === "number" &&
            typeof zoom === "number"
        ) {
            camera.x = x;
            camera.y = y;
            camera.zoom = zoom;
        }
    } catch {}
}

loadView();

let lastViewSaveTime = 0;

let hoverX = -1;
let hoverY = -1;

let lastHoverX = null;
let lastHoverY = null;

let pointerX = null;
let pointerY = null;

function updateHover() {
    if (pointerX === null || pointerY === null) return;

    const p = screenToWorld(pointerX, pointerY);

    hoverX = p.x;
    hoverY = p.y;

    const coords = {
        x: Math.floor(p.x),
        y: Math.floor(p.y)
    };

    if (p.x >= 0 && p.x < SIZE && p.y >= 0 && p.y < SIZE) {
        coordsDisplay.innerText = `(${coords.x}, ${coords.y})`;
    } else {
        coordsDisplay.innerText = `(-, -)`;
    }
}

const remoteHovers = [];
let onlineCount = 1;

// Unique ID assigned by the server
let myId = null;

let dragging = false;
let lastX = 0;
let lastY = 0;
let didDrag = false;

let ws = null;

const connectionStatus = document.getElementById("connectionStatus");

function updateConnectionStatus() {
    if (ws?.readyState === WebSocket.OPEN) {
        connectionStatus.textContent = "Connected";
        connectionStatus.className = "connected";
        connectionStatus.disabled = true;
    } else if (ws?.readyState === WebSocket.CONNECTING) {
        connectionStatus.textContent = "Connecting...";
        connectionStatus.className = "connecting";
        connectionStatus.disabled = true;
    } else {
        connectionStatus.textContent = "Disconnected - Retry";
        connectionStatus.className = "disconnected";
        connectionStatus.disabled = false;
    }
}

function connect() {
    if (ws?.readyState === WebSocket.OPEN ||
        ws?.readyState === WebSocket.CONNECTING) {
        return;
    }

    updateConnectionStatus();

    ws = new WebSocket("wss://api.themango.click/mango-grid");
    ws.binaryType = "arraybuffer";

    ws.onopen = () => {
        updateConnectionStatus();
    };

    ws.onclose = () => {
        updateConnectionStatus();
    };

    ws.onerror = () => {
        updateConnectionStatus();
    };

    ws.onmessage = async (e) => {
        if (typeof e.data !== "string") {
            const ds = new DecompressionStream("deflate-raw");

            const stream = new Blob([e.data])
                .stream()
                .pipeThrough(ds);

            const decompressed =
                await new Response(stream).arrayBuffer();

            console.log("DECOMPRESSED:", decompressed.byteLength);

            const arr = new Uint32Array(decompressed);

            grid.set(arr);
            pixels32.set(grid);

            offCtx.putImageData(imageData, 0, 0);

            needsRender = true;

            document.getElementById("loader").style.display = "none";

            return;
        }

        const data = JSON.parse(e.data);

        if (data.type === "id") {
            myId = data.id;
            return;
        }

        if (data.type === "auth") {
            if (data.success) {
                isAdmin = true;
                document.getElementById("adminPanel").style.display = "none";
                freezeBtn.style.display = "inline-block";
                freezeBtn.textContent = frozen ? "Unfreeze Grid" : "Freeze Grid";
            } else if (data.reason === "too_many_attempts") {
                alert("Too many attempts");
                document.getElementById("adminPanel").style.display = "none";
            } else {
                alert("Wrong code");
            }
        }

        if (data.type === "count") {
            onlineCount = data.count;

            if (onlineCount <= 1) {
                remoteHovers.length = 0;
                needsRender = true;
            }

            document.getElementById("onlineCount").textContent =
                `Online: ${data.count}`;
        }

        if (data.type === "place") {
            const { x, y, color } = data;

            const i = y * SIZE + x;
            grid[i] = color;

            const r = color & 255;
            const g = (color >> 8) & 255;
            const b = (color >> 16) & 255;

            offCtx.fillStyle = `rgb(${r},${g},${b})`;
            offCtx.fillRect(x, y, 1, 1);

            needsRender = true;

            const s = placeSound.cloneNode();
            s.play();
        }

        if (data.type === "cooldown") {
            nextAllowedTime = Date.now() + data.remaining;
        }

        if (data.type === "hovers") {
            if (onlineCount <= 1) return;

            remoteHovers.length = 0;

            for (const hover of data.hovers) {
                // Discard our own hover
                if (hover.id === myId) continue;

                remoteHovers.push(hover);
            }

            needsRender = true;
        }

        if (data.type === "chat") {
            if (data.admin) {
                const message = document.createElement("div");
                message.className = "adminMessage";
                message.textContent = data.message;

                adminMessages.appendChild(message);

                setTimeout(() => {
                    message.remove();
                }, 15000);
            } else {
                addChatBubble(data.message, data.x, data.y);
            }
        }

        if (data.type === "freeze") {
            frozen = data.frozen;
            freezeBtn.textContent = frozen ? "Unfreeze Grid" : "Freeze Grid";
            needsRender = true
        }
    };
}

connectionStatus.onclick = connect;

connect();

let nextAllowedTime = Date.now() + 5000;

let isAdmin = false;
let frozen = false;

const COOLDOWN_MS = 5000;

window.addEventListener('beforeunload', () => {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.close();
  }
});


function drawPixel(x, y, color) {
    ctx.fillStyle =
        `#${(color & 0xFFFFFF).toString(16).padStart(6, "0")}`;

    ctx.fillRect(
        x * camera.zoom + camera.x,
        y * camera.zoom + camera.y,
        camera.zoom,
        camera.zoom
    );
}

freezeBtn.onclick = () => {
    if (!isAdmin || ws?.readyState !== WebSocket.OPEN) return;

    ws.send(JSON.stringify({
        type: "freeze"
    }));
};

window.onpointerleave = () => {
    pointerX = null;
    pointerY = null;
    hoverX = -1;
    hoverY = -1;

    coordsDisplay.innerText = `(-, -)`;
    needsRender = true;
};

canvas.onpointerdown = (e) => {
    if (e.button === 1) {
        e.preventDefault();

        const p = screenToGrid(e.clientX, e.clientY);

        if (
            p.x >= 0 &&
            p.x < SIZE &&
            p.y >= 0 &&
            p.y < SIZE
        ) {
            const color = grid[p.y * SIZE + p.x] >>> 0;

            // Find the matching palette color
            const index = colorPacked.findIndex(
                c => (c & 0x00FFFFFF) === (color & 0x00FFFFFF)
            );

            if (index !== -1) {
                selectColor(index);
            }
        }

        return;
    }

    dragging = true;
    didDrag = false;

    lastX = e.clientX;
    lastY = e.clientY;
};

canvas.onclick = (e) => {
    if (e.button !== 0) return;
    if (didDrag) return;

    if (frozen && !isAdmin) return;

    const now = Date.now();

    if (!isAdmin && now < nextAllowedTime) return;


    const p = screenToGrid(e.clientX, e.clientY);

    const x = p.x;
    const y = p.y;

    if (x < 0 || x >= SIZE || y < 0 || y >= SIZE) return;

    const i = y * SIZE + x;

    const current = grid[i] >>> 0;
    const packed = colorPacked[selectedColor] >>> 0;

    if ((current & 0x00FFFFFF) === (packed & 0x00FFFFFF)) return;

    const s = placeSound.cloneNode();
    s.play();

    ws.send(JSON.stringify({
        type: "place",
        x,
        y,
        color: packed
    }));

    if (!isAdmin) {
        nextAllowedTime = Date.now() + COOLDOWN_MS;
    }
};

window.onpointerup = () => {
    if (dragging) {
        const now = Date.now();

        if (now - lastViewSaveTime > 200) {
            saveView();
            lastViewSaveTime = now;
        }
    }

    dragging = false;
};

const coordsDisplay = document.getElementById("coords");

window.addEventListener("pointermove", (e) => {
    pointerX = e.clientX;
    pointerY = e.clientY;

    if (dragging) {
        const dx = e.clientX - lastX;
        const dy = e.clientY - lastY;

        if (dx !== 0 || dy !== 0) {
            didDrag = true;
        }

        camera.x -= dx / camera.zoom;
        camera.y -= dy / camera.zoom;

        lastX = e.clientX;
        lastY = e.clientY;
    }

    updateHover();
    needsRender = true;
});

canvas.addEventListener("wheel", (e) => {
    e.preventDefault();

    if (e.shiftKey) {
        if (e.deltaY < 0) {
            selectColor(
                Math.max(0, selectedColor - 1)
            );
        } else {
            selectColor(
                Math.min(colors.length - 1, selectedColor + 1)
            );
        }

        return;
    }

    zoom(
        e.deltaY < 0 ? 1.1 : 1 / 1.1,
        e.clientX,
        e.clientY
    );
});

function zoom(scale, x, y) {

    const before = screenToWorld(x, y);

    camera.zoom *= scale;

    const after = screenToWorld(x, y);

    camera.x += before.x - after.x;
    camera.y += before.y - after.y;

    needsRender = true;

    const now = Date.now();

    if (now - lastViewSaveTime > 200) {
        saveView();
        lastViewSaveTime = now;
    }
}

function isTyping() {
    return (
        document.activeElement.tagName === "INPUT" ||
        document.activeElement.tagName === "TEXTAREA"
    );
}

window.addEventListener("keydown", (e) => {
    if (isTyping()) return;

    keys[e.key.toLowerCase()] = true;
});

window.addEventListener("keyup", (e) => {
    keys[e.key.toLowerCase()] = false;
});

document.getElementById("zoomInBtn").addEventListener("click", (e) => {
    zoom(1.2, canvas.width / 2, canvas.height / 2);
});

document.getElementById("zoomOutBtn").addEventListener("click", (e) => {
    zoom(1 / 1.2, canvas.width / 2, canvas.height / 2);
});

function submitAdminCode() {
    const code = adminCode.value;

    ws.send(JSON.stringify({
        type: "auth",
        code
    }));
}

authBtn.onclick = submitAdminCode;

adminCode.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
        e.preventDefault();
        submitAdminCode();
    }
});

document.getElementById("exportBtn").onclick = () => {
    const now = new Date();

    const pad = (n) => n.toString().padStart(2, "0");

    const filename =
        `grid_${now.getFullYear()}-` +
        `${pad(now.getMonth() + 1)}-` +
        `${pad(now.getDate())}_` +
        `${pad(now.getHours())}-` +
        `${pad(now.getMinutes())}-` +
        `${pad(now.getSeconds())}.png`;

    const link = document.createElement("a");

    link.download = filename;
    link.href = off.toDataURL("image/png");
    link.click();
};

const adminMessages = document.getElementById("adminMessages");
const chatBubblesDiv = document.getElementById("chatBubbles");
const chatBubbles = [];

function addChatBubble(message, x, y) {
    const element = document.createElement("div");

    element.className = "chatBubble";
    element.textContent = message;

    chatBubblesDiv.appendChild(element);

    chatBubbles.push({
        element,
        x,
        y,
        expires: performance.now() + 4000
    });

    needsRender = true;
}

const chatInput = document.getElementById("chatInput");
const chatText = document.getElementById("chatText");

document.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;

    // Don't open chat when already typing somewhere
    if (
        document.activeElement === chatText ||
        document.activeElement.tagName === "INPUT"
    ) {
        return;
    }

    chatInput.style.display = "block";
    chatText.focus();

    e.preventDefault();
});

chatText.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;

    e.preventDefault();
    e.stopPropagation();

    const message = chatText.value.trim();

    chatText.value = "";
    chatInput.style.display = "none";
    chatText.blur();

    if (!message) return;

    const rect = canvas.getBoundingClientRect();

    const p = screenToGrid(
        rect.left + rect.width / 2,
        rect.top + rect.height / 2
    );

    if (
        p.x >= 0 && p.x < SIZE &&
        p.y >= 0 && p.y < SIZE
    ) {
        ws.send(JSON.stringify({
            type: "chat",
            message,
            x: p.x,
            y: p.y
        }));
    }
});

function worldToScreen(x, y) {
    return {
        x: (x - camera.x) * camera.zoom,
        y: (y - camera.y) * camera.zoom
    };
}

function screenToWorld(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();

    return {
        x: (clientX - rect.left) / camera.zoom + camera.x,
        y: (clientY - rect.top) / camera.zoom + camera.y
    };
}

function screenToGrid(clientX, clientY) {
    const p = screenToWorld(clientX, clientY);

    return {
        x: Math.floor(p.x),
        y: Math.floor(p.y)
    };
}

let lastTime = performance.now();

function render(time) {
    const dt = (time - lastTime) / 1000;
    lastTime = time;

    const speed = 1000 * dt / camera.zoom;

    if (keys["w"]) camera.y -= speed;
    if (keys["a"]) camera.x -= speed;
    if (keys["s"]) camera.y += speed;
    if (keys["d"]) camera.x += speed;

    const scale = 1.05 ** (dt * 60);

    if (keys["e"]) zoom(scale, canvas.width / 2, canvas.height / 2);
    if (keys["q"]) zoom(1 / scale, canvas.width / 2, canvas.height / 2);

    if (Object.values(keys).some(Boolean)) {
        updateHover();
        needsRender = true;
    }


    const now = performance.now();

    for (let i = chatBubbles.length - 1; i >= 0; i--) {
        const bubble = chatBubbles[i];

        if (now >= bubble.expires) {
            bubble.element.remove();
            chatBubbles.splice(i, 1);
            continue;
        }

        const p = worldToScreen(
            bubble.x + 0.5,
            bubble.y + 0.5
        );

        bubble.element.style.left = `${p.x}px`;
        bubble.element.style.top = `${p.y}px`;
    }

    if (!needsRender) {
        requestAnimationFrame(render);
        return;
    }

    needsRender = false;

    ctx.clearRect(
        0,
        0,
        canvas.width,
        canvas.height
    );

    ctx.fillStyle = "#222222";

    ctx.fillRect(
        0,
        0,
        canvas.width,
        canvas.height
    );

    ctx.imageSmoothingEnabled = camera.zoom < 1;
    ctx.imageSmoothingQuality = "high";


    ctx.drawImage(
        off,
        camera.x,
        camera.y,
        canvas.width / camera.zoom,
        canvas.height / camera.zoom,
        0,
        0,
        canvas.width,
        canvas.height
    );

    // Local hover
    if (
        (!frozen || isAdmin) &&
        hoverX >= 0 &&
        hoverX < SIZE &&
        hoverY >= 0 &&
        hoverY < SIZE
    ) {
        const localTx = Math.floor(hoverX);
        const localTy = Math.floor(hoverY);
        const localTileScreen = worldToScreen(localTx, localTy);

        ctx.strokeStyle = colors[selectedColor];
        ctx.lineWidth = 2;

        ctx.strokeRect(
            localTileScreen.x,
            localTileScreen.y,
            camera.zoom,
            camera.zoom
        );

        canvas.style.cursor = "crosshair";
    } else {
        canvas.style.cursor = "default";
    }

    // Remote hovers
    for (const h of remoteHovers) {
        if (h.id === myId) continue;

        if (
            h.x < 0 ||
            h.x >= SIZE ||
            h.y < 0 ||
            h.y >= SIZE
        ) {
            continue;
        }

        const r = h.color & 255;
        const g = (h.color >> 8) & 255;
        const b = (h.color >> 16) & 255;

        if (!frozen || h.admin) {
            const tx = Math.floor(h.x);
            const ty = Math.floor(h.y);
            const tileScreen = worldToScreen(tx, ty);

            ctx.strokeStyle = `rgb(${r},${g},${b})`;
            ctx.lineWidth = 2;

            ctx.strokeRect(
                tileScreen.x,
                tileScreen.y,
                camera.zoom,
                camera.zoom
            );
        }
        
        const cursorScreen = worldToScreen(h.x, h.y);

        ctx.beginPath();
        ctx.arc(cursorScreen.x, cursorScreen.y, 4, 0, Math.PI * 2);
        ctx.fillStyle = "#000000";
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = h.admin ? "#00ff00" : "#ffffff";
        ctx.stroke();
    }

    requestAnimationFrame(render);
}

const cooldownEl = document.getElementById("cooldown");

setInterval(() => {
    if (frozen) {
        cooldownEl.innerText = "Frozen";
        cooldownEl.style.backgroundColor = "#909000";
        return;
    }

    const remaining = Math.max(
        0,
        nextAllowedTime - Date.now()
    );

    if (remaining > 0) {
        cooldownEl.innerText =
            `Cooldown: ${Math.ceil(remaining / 1000)}s`;

        cooldownEl.style.backgroundColor = "#900000";
    } else {
        cooldownEl.innerText = "Ready";
        cooldownEl.style.backgroundColor = "#009000";
    }
}, 200);

setInterval(() => {
    if (!ws || ws.readyState !== 1) return;
    if (onlineCount <= 1) return;

    if (
        hoverX === lastHoverX &&
        hoverY === lastHoverY
    ) {
        return;
    }

	lastHoverX = hoverX;
    lastHoverY = hoverY;

    ws.send(JSON.stringify({
        type: "hover",
        x: Math.round(hoverX * 100) / 100,
        y: Math.round(hoverY * 100) / 100,
        color: colorPacked[selectedColor]
    }));
}, 200);

requestAnimationFrame(render);
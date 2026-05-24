document.addEventListener('DOMContentLoaded', () => {
    const chatWindow = document.getElementById('chat-window');
    const userInput = document.getElementById('user-input');
    const sendBtn = document.getElementById('send-btn');
    const micBtn = document.getElementById('mic-btn');
    const wakeStatus = document.getElementById('wake-status');
    const scrollToBottomBtn = document.getElementById('scroll-to-bottom-btn');
    const coreStatus = document.getElementById('core-status');
    const proLoader = document.getElementById('pro-loader');
    const visualizerContainer = document.getElementById('visualizer-container');

    // Inisialisasi Audio Context untuk suara digital
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    const audioCtx = new AudioContext();
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 64;
    const bufferLength = analyser.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);
    let visualizerBars = [];

    // Inisialisasi Terminal Log Sistem secara dinamis
    const logContainer = document.createElement('div');
    logContainer.className = 'system-logs';
    document.querySelector('.jarvis-container').appendChild(logContainer);

    function addSystemLog(message, type = 'info') {
        const entry = document.createElement('div');
        entry.className = `log-entry ${type}`;
        const time = new Date().toLocaleTimeString('id-ID', { hour12: false });
        entry.textContent = `[${time}] ${message}`;
        logContainer.appendChild(entry);
        logContainer.scrollTop = logContainer.scrollHeight;
    }

    let inactivityTimer;
    const INACTIVITY_LIMIT = 10 * 60 * 1000; // Batas 10 menit (dalam milidetik)

    // Buat elemen bar visualizer secara dinamis
    function initVisualizer() {
        for (let i = 0; i < 20; i++) {
            const bar = document.createElement('div');
            bar.className = 'visualizer-bar';
            visualizerContainer.appendChild(bar);
            visualizerBars.push(bar);
        }
    }
    initVisualizer();

    async function toggleVisualizer(active) {
        if (active) {
            try {
                if (!window.micStream) {
                    window.micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
                    const source = audioCtx.createMediaStreamSource(window.micStream);
                    source.connect(analyser);
                }
                visualizerContainer.classList.add('active');
                renderVisualizer();
            } catch (err) {
                console.error("Gagal akses mic untuk visualizer:", err);
                appendMessage('model', "Peringatan: Gagal mengakses sensor audio. Pastikan izin mikrofon aktif.");
            }
        } else {
            visualizerContainer.classList.remove('active');
        }
    }

    function renderVisualizer() {
        if (!visualizerContainer.classList.contains('active')) return;
        analyser.getByteFrequencyData(dataArray);
        visualizerBars.forEach((bar, i) => {
            // Mapping data frekuensi ke tinggi bar (max 50px)
            const height = (dataArray[i % bufferLength] / 255) * 50 + 4;
            bar.style.height = `${height}px`;
        });
        requestAnimationFrame(renderVisualizer);
    }

    // Fungsi untuk menghasilkan suara beep digital pendek
    function playBeep() {
        if (audioCtx.state === 'suspended') audioCtx.resume();

        const oscillator = audioCtx.createOscillator();
        const gainNode = audioCtx.createGain();

        oscillator.connect(gainNode);
        gainNode.connect(audioCtx.destination);

        oscillator.type = 'square'; // Suara kotak memberikan kesan digital/robotik
        oscillator.frequency.setValueAtTime(800, audioCtx.currentTime); // Frekuensi suara
        gainNode.gain.setValueAtTime(0.03, audioCtx.currentTime); // Volume sangat rendah agar tidak mengganggu
        gainNode.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.04); // Efek fade out cepat

        oscillator.start();
        oscillator.stop(audioCtx.currentTime + 0.04);
    }

    // Fungsi untuk mereset timer aktivitas
    function resetInactivityTimer() {
        clearTimeout(inactivityTimer);
        inactivityTimer = setTimeout(() => {
            const reminders = [
                "Ikhsan, Anda masih di sana? Saya mulai bosan menghitung pixel di layar ini.",
                "Sistem masih aktif, Ikhsan. Katakan saja jika Anda butuh sesuatu.",
                "Hanya memastikan Anda tidak tertidur di depan keyboard, Ikhsan. Saya tetap siaga.",
                "Sepuluh menit tanpa instruksi. Saya akan tetap di sini jika Anda membutuhkan bantuan produktivitas."
            ];
            const randomMsg = reminders[Math.floor(Math.random() * reminders.length)];
            // J.A.R.V.I.S menyapa secara otomatis
            appendMessage('model', randomMsg);
        }, INACTIVITY_LIMIT);
    }

    // Fungsi Text-to-Speech untuk narasi J.A.R.V.I.S
    function speak(text) {
        if (!window.speechSynthesis) return;
        // Batalkan narasi yang sedang berjalan agar tidak tumpang tindih
        window.speechSynthesis.cancel();

        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = 'id-ID'; // Set ke Bahasa Indonesia
        utterance.pitch = 0.8;    // Pitch diturunkan sedikit agar suara lebih berat seperti Jarvis
        utterance.rate = 1.0;     // Kecepatan bicara normal
        window.speechSynthesis.speak(utterance);
    }

    // Fungsi untuk mendapatkan sapaan berdasarkan waktu saat ini
    const getTimeGreeting = () => {
        const hour = new Date().getHours();
        if (hour >= 5 && hour < 11) return "Selamat pagi";
        if (hour >= 11 && hour < 15) return "Selamat siang";
        if (hour >= 15 && hour < 18) return "Selamat sore";
        return "Selamat malam";
    };

    // Trigger pesan sambutan awal saat pengguna pertama kali berinteraksi dengan halaman
    const handleFirstInteraction = () => {
        const timeGreeting = getTimeGreeting();
        const modelMessageElement = chatWindow.querySelector('.message.model');
        if (!modelMessageElement) return;

        const originalText = modelMessageElement.innerText;
        const fullGreeting = `${timeGreeting}, Ikhsan. ${originalText}`;

        // Update teks di UI agar sinkron dengan suara
        modelMessageElement.innerText = fullGreeting;
        speak(fullGreeting);
    };
    document.addEventListener('click', handleFirstInteraction, { once: true });

    // Konfigurasi Speech-to-Text (STT) & Wake Word
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (SpeechRecognition) {
        const recognition = new SpeechRecognition();
        const wakeWordRecognition = new SpeechRecognition();

        recognition.lang = 'id-ID'; // Menggunakan Bahasa Indonesia
        recognition.interimResults = false;
        recognition.maxAlternatives = 1;

        recognition.onstart = () => {
            micBtn.classList.add('listening');
            toggleVisualizer(true);
        };

        recognition.onend = () => {
            micBtn.classList.remove('listening');
            toggleVisualizer(false);
            startWakeWordDetection(); // Mulai deteksi wake word lagi setelah selesai bicara
        };

        recognition.onresult = (event) => {
            const transcript = event.results[0][0].transcript;
            userInput.value = transcript;
            handleChat(); // Otomatis mengirim pesan setelah suara dideteksi
        };

        micBtn.addEventListener('click', () => {
            wakeWordRecognition.stop();
            recognition.start();
        });

        recognition.onerror = (event) => {
            micBtn.classList.remove('listening');
            toggleVisualizer(false);

            if (event.error === 'not-allowed') {
                const msg = "Akses mikrofon ditolak. Mohon aktifkan izin mikrofon pada pengaturan browser Anda.";
                speak(msg);
                appendMessage('model', msg);
            } else if (event.error === 'no-microphone') {
                const msg = "Sistem tidak dapat menemukan mikrofon. Pastikan perangkat terhubung.";
                speak(msg);
                appendMessage('model', msg);
            } else if (event.error !== 'no-speech' && event.error !== 'aborted') {
                console.error("Speech Recognition Error:", event.error);
                appendMessage('model', `Masalah teknis terdeteksi pada sensor suara: ${event.error}`);
            }
        };

        // Logika Deteksi Wake Word "Jarvis"
        wakeWordRecognition.continuous = true;
        wakeWordRecognition.lang = 'id-ID';

        wakeWordRecognition.onresult = (event) => {
            const transcript = event.results[event.results.length - 1][0].transcript.toLowerCase();
            if (transcript.includes('jarvis')) {
                wakeWordRecognition.stop();
                playBeep();
                speak("Ya, Ikhsan? Saya mendengarkan.");
                setTimeout(() => recognition.start(), 1500); // Beri jeda agar Jarvis selesai bicara sebelum mendengarkan
            }
        };

        wakeWordRecognition.onerror = (event) => {
            if (event.error === 'not-allowed') {
                wakeStatus.innerText = "WAKE WORD: ACCESS DENIED";
                wakeStatus.classList.remove('active');
            }
        };

        function startWakeWordDetection() {
            try {
                wakeWordRecognition.start();
                wakeStatus.innerText = "WAKE WORD: ACTIVE";
                wakeStatus.classList.add('active');
            } catch (e) { /* Cegah error jika sudah jalan */ }
        }

        // Aktifkan Wake Word setelah interaksi pertama
        document.addEventListener('click', startWakeWordDetection, { once: true });
    } else {
        micBtn.style.display = 'none'; // Sembunyikan tombol jika browser tidak mendukung
    }

    // Deteksi hardware mikrofon yang dilepas/dipasang secara real-time
    if (navigator.mediaDevices && navigator.mediaDevices.ondevicechange !== undefined) {
        navigator.mediaDevices.ondevicechange = () => {
            navigator.mediaDevices.enumerateDevices().then(devices => {
                const hasMic = devices.some(device => device.kind === 'audioinput');
                if (!hasMic) {
                    speak("Peringatan, mikrofon terputus.");
                    appendMessage('model', "Sensor suara terputus. J.A.R.V.I.S tidak dapat mendengar perintah Anda.");
                }
            });
        };
    }

    // Logika untuk tombol "Scroll to Bottom"
    function toggleScrollButton() {
        // Tampilkan tombol jika tidak di paling bawah
        if (chatWindow.scrollHeight - chatWindow.scrollTop > chatWindow.clientHeight + 100) { // +100 untuk sedikit margin
            scrollToBottomBtn.classList.add('visible');
            scrollToBottomBtn.classList.remove('hidden');
        } else {
            scrollToBottomBtn.classList.remove('visible');
            scrollToBottomBtn.classList.add('hidden');
        }
    }
    chatWindow.addEventListener('scroll', toggleScrollButton);
    scrollToBottomBtn.addEventListener('click', () => {
        chatWindow.scrollTo({ top: chatWindow.scrollHeight, behavior: 'smooth' });
    });

    // Fungsi untuk menambahkan pesan ke jendela chat
    function appendMessage(role, text, isStreaming = false) {
        const msgDiv = document.createElement('div');
        msgDiv.classList.add('message', role);
        chatWindow.appendChild(msgDiv);

        // Tentukan apakah user berada di dekat bawah sebelum pesan baru ditambah
        // Jika user sedang scroll ke atas, kita tidak akan memaksa auto-scroll
        const isNearBottom = chatWindow.scrollHeight - chatWindow.scrollTop <= chatWindow.clientHeight + 150;

        if (role === 'model') {
            if (isStreaming) return msgDiv; // Langsung kembalikan elemen untuk diupdate via stream

            speak(text); // Narasi AI setiap kali Jarvis merespon
            let i = 0;
            const typingSpeed = 15; // Sedikit lebih cepat untuk kesan responsif

            function typeWriter() {
                if (i < text.length) {
                    if (text.charAt(i) !== ' ') playBeep();

                    msgDiv.textContent += text.charAt(i);
                    i++;

                    // Scroll instan mengikuti teks hanya jika posisi sudah di bawah
                    if (isNearBottom) {
                        chatWindow.scrollTop = chatWindow.scrollHeight;
                    }
                    setTimeout(typeWriter, typingSpeed);
                } else {
                    // Setelah selesai mengetik, cek lagi posisi scroll untuk tombol
                    toggleScrollButton();
                }
            }
            typeWriter();
        } else {
            msgDiv.textContent = text;
            // Scroll instan untuk pesan user agar terasa snappy dan responsif
            chatWindow.scrollTop = chatWindow.scrollHeight;
            // Setelah pesan user, cek lagi posisi scroll untuk tombol
            toggleScrollButton();
        }

        return msgDiv;
    }

    async function handleChat() {
        const message = userInput.value.trim();
        if (!message) return;

        // Tampilkan pesan user
        appendMessage('user', message);
        userInput.value = '';

        // Kunci input agar tidak terjadi double-send saat sedang memproses
        userInput.disabled = true;
        sendBtn.disabled = true;
        sendBtn.textContent = 'ANALYZING...';

        // Notifikasi suara proaktif untuk permintaan kompleks
        const complexKeywords = ['analisis', 'coding', 'kompleks', 'rumit', 'logika', 'hitung', 'buatkan kode'];
        const searchKeywords = ['ingat', 'cari', 'pernah', 'dulu', 'memori', 'ingat tidak'];
        const scheduleKeywords = ['jadwal', 'kuliah', 'matkul', 'kampus'];
        const navKeywords = ['perjalanan', 'waktu', 'sampai', 'macet', 'estimasi', 'rute'];

        if (complexKeywords.some(keyword => message.toLowerCase().includes(keyword))) {
            speak("Permintaan kompleks terdeteksi. Mengalihkan ke core Pro untuk analisis mendalam.");
            proLoader.classList.remove('hidden');
            addSystemLog("Core switching: Redirecting to GEMINI-1.5-PRO", "warn");
        } else if (searchKeywords.some(kw => message.toLowerCase().includes(kw))) {
            speak("Mengakses protokol memori. Memindai basis data untuk informasi relevan.");
            coreStatus.innerText = "STATUS: SCANNING MEMORIES...";
            coreStatus.classList.add('scanning-active');
            addSystemLog("Memory Retrieval Protocol: Scanning local SQLite DB...");
        } else if (scheduleKeywords.some(kw => message.toLowerCase().includes(kw))) {
            speak("Mengakses server akademik. Mengambil jadwal kuliah Anda.");
            coreStatus.innerText = "STATUS: RETRIEVING SCHEDULE...";
            coreStatus.classList.add('scanning-active');
        } else if (navKeywords.some(kw => message.toLowerCase().includes(kw))) {
            speak("Menghubungkan ke satelit GPS. Menghitung estimasi waktu perjalanan.");
            coreStatus.innerText = "STATUS: CALCULATING ROUTE...";
            coreStatus.classList.add('scanning-active');
        }

        addSystemLog(`Sending request to API using ${message.length} bytes...`);

        try {
            const response = await fetch('/api/chat', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ message })
            });

            if (!response.ok) {
                const errorData = await response.json();
                addSystemLog(`API Error ${response.status}: ${errorData.technical || 'Unknown error'}`, "error");
                coreStatus.classList.remove('scanning-active');
                appendMessage('model', errorData.reply || 'Maaf Ikhsan, sistem mendeteksi gangguan pada jalur komunikasi.');
                return;
            }

            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let modelMessageDiv = null;
            let fullReply = "";
            let streamBuffer = ""; // Menampung potongan JSON yang belum lengkap

            while (true) {
                const { done, value } = await reader.read();
                if (done) break;

                streamBuffer += decoder.decode(value, { stream: true });

                let lines = streamBuffer.split('\n');
                streamBuffer = lines.pop(); // Simpan baris terakhir yang mungkin belum selesai ke buffer

                for (const line of lines) {
                    if (!line.trim()) continue;
                    try {
                        const data = JSON.parse(line);
                        if (!modelMessageDiv) {
                            modelMessageDiv = appendMessage('model', '', true);
                            coreStatus.classList.remove('scanning-active');

                            // Update Status Core
                            const isPro = data.model === 'gemini-1.5-pro';
                            const emotionLabel = data.emotion !== 'netral' ? ` | MOOD: ${data.emotion.toUpperCase()}` : '';

                            coreStatus.innerText = `CORE: ${isPro ? 'PRO' : 'FLASH'}${emotionLabel}`;
                            coreStatus.className = `core-status mood-${data.emotion}`;

                            if (isPro) coreStatus.classList.add('core-pro-active');
                            else coreStatus.classList.remove('core-pro-active');
                        }

                        fullReply += data.chunk;
                        modelMessageDiv.textContent = fullReply;
                        if (data.chunk.trim()) playBeep();
                        if (data.error) addSystemLog(`Stream Error: ${data.error}`, "error");

                        chatWindow.scrollTop = chatWindow.scrollHeight;
                    } catch (e) {
                        console.error("Error parsing stream chunk:", e);
                    }
                }
            }
            addSystemLog("Response complete. Stream closed.");
            speak(fullReply); // Speak the full content once finished

        } catch (error) {
            console.error('Connection Error:', error);
            appendMessage('model', 'Maaf Ikhsan, sistem mendeteksi gangguan pada jalur komunikasi. Silakan coba lagi.');
        } finally {
            userInput.disabled = false;
            sendBtn.disabled = false;
            sendBtn.textContent = 'EXECUTE';
            userInput.focus();
            proLoader.classList.add('hidden');
        }
    }

    // Tambahkan listener global untuk mendeteksi aktivitas user
    ['mousedown', 'keydown', 'touchstart'].forEach(event => {
        document.addEventListener(event, resetInactivityTimer);
    });

    addSystemLog("J.A.R.V.I.S System Initialized. All cores online.");

    sendBtn.addEventListener('click', handleChat);
    userInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') handleChat();
    });
});
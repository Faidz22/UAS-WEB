// --- Import Library ---
const express = require('express');
const cors = require('cors'); // Untuk mengatasi error CORS
const mysql = require('mysql2/promise'); 
const bcrypt = require('bcryptjs'); // Untuk hash password
const crypto = require('crypto'); // Untuk token acak
const jwt = require('jsonwebtoken'); // Untuk token login (tiket)

const app = express();

// --- Middleware ---
app.use(cors()); // Izinkan permintaan dari frontend (Live Server)
app.use(express.json()); // Agar server bisa baca data JSON

// --- Konfigurasi Database ---
const dbConfig = {
    host: 'localhost',
    user: 'root',
    password: '', 
    database: 'db_gudang'
};

// --- Kunci Rahasia untuk Token (JWT) ---
// Ganti ini dengan teks acak yang panjang dan rahasia
const RAHASIA_TOKEN = 'ini-adalah-kunci-rahasia-anda-ganti-nanti';

// ===========================================
// === API ENDPOINT REGISTRASI (TRIK 1)
// ===========================================
app.post('/api/register', async (req, res) => {
    try {
        const { email, password } = req.body;

        if (!email || !password) {
            return res.status(400).json({ message: 'Email dan password tidak boleh kosong.' });
        }

        const connection = await mysql.createConnection(dbConfig);
        const [rows] = await connection.execute(
            'SELECT id FROM users WHERE email = ?',
            [email]
        );

        if (rows.length > 0) {
            await connection.end();
            return res.status(400).json({ message: 'Email sudah terdaftar.' });
        }

        const salt = await bcrypt.genSalt(10);
        const password_hash = await bcrypt.hash(password, salt);
        const activation_token = crypto.randomBytes(32).toString('hex');

        await connection.execute(
            'INSERT INTO users (email, password_hash, status, activation_token) VALUES (?, ?, ?, ?)',
            [email, password_hash, 'PENDING', activation_token]
        );
        
        await connection.end();

        const activation_link = `http://localhost:3000/api/activate?token=${activation_token}`;

        // KIRIM LINK AKTIVASI KE KONSOL (TERMINAL)
        console.log('====================================================');
        console.log(`== LINK AKTIVASI UNTUK: ${email}`);
        console.log(`== LINK: ${activation_link}`);
        console.log('====================================================');

        res.status(201).json({ message: 'Registrasi berhasil. Cek TERMINAL VS CODE untuk link aktivasi.' });

    } catch (error) {
        console.error('Error di /api/register:', error);
        res.status(500).json({ message: 'Terjadi kesalahan pada server.' });
    }
});

// ===========================================
// === API ENDPOINT AKTIVASI
// ===========================================
app.get('/api/activate', async (req, res) => {
    try {
        const { token } = req.query; 

        if (!token) {
            return res.status(400).send('<h1>Aktivasi Gagal</h1><p>Token aktivasi tidak ditemukan.</p>');
        }

        const connection = await mysql.createConnection(dbConfig);
        const [rows] = await connection.execute(
            'SELECT id, status FROM users WHERE activation_token = ?',
            [token]
        );

        if (rows.length === 0) {
            await connection.end();
            return res.status(400).send('<h1>Aktivasi Gagal</h1><p>Token tidak valid atau sudah kedaluwarsa.</p>');
        }

        const user = rows[0];
        if (user.status === 'ACTIVE') {
            await connection.end();
            return res.status(200).send('<h1>Akun Sudah Aktif</h1><p>Akun Anda sudah diaktivasi sebelumnya. Silakan login.</p>');
        }

        await connection.execute(
            'UPDATE users SET status = ?, activation_token = NULL WHERE id = ?',
            ['ACTIVE', user.id]
        );
        
        await connection.end();
        res.send('<h1>Aktivasi Berhasil!</h1><p>Akun Anda telah aktif. Silakan kembali ke halaman login.</p>');

    } catch (error) {
        console.error('Error di /api/activate:', error);
        res.status(500).send('<h1>Error</h1><p>Terjadi kesalahan pada server.</p>');
    }
});

// ===========================================
// === API ENDPOINT LOGIN
// ===========================================
app.post('/api/login', async (req, res) => {
    try {
        const { email, password } = req.body;
        const connection = await mysql.createConnection(dbConfig);

        // 1. Cari pengguna berdasarkan email
        const [rows] = await connection.execute(
            'SELECT * FROM users WHERE email = ?',
            [email]
        );

        if (rows.length === 0) {
            await connection.end();
            return res.status(401).json({ message: 'Email atau password salah.' });
        }

        const user = rows[0];

        // 2. Cek status akun
        if (user.status !== 'ACTIVE') {
            await connection.end();
            return res.status(401).json({ message: 'Akun Anda belum aktif. Silakan cek email aktivasi.' });
        }

        // 3. Bandingkan password
        const isPasswordMatch = await bcrypt.compare(password, user.password_hash);
        if (!isPasswordMatch) {
            await connection.end();
            return res.status(401).json({ message: 'Email atau password salah.' });
        }

        // 4. Jika semua benar, buat "Tiket" (JWT Token)
        const token = jwt.sign(
            { id: user.id, email: user.email, role: user.role }, // Data yang disimpan di token
            RAHASIA_TOKEN, // Kunci rahasia
            { expiresIn: '1h' } // Token hangus dalam 1 jam
        );

        await connection.end();
        res.json({ message: 'Login berhasil', token: token });

    } catch (error) {
        console.error('Error di /api/login:', error);
        res.status(500).json({ message: 'Terjadi kesalahan pada server.' });
    }
});

// ===========================================
// === MIDDLEWARE (SATPAM) UNTUK CEK TIKET (TOKEN)
// ===========================================
function authMiddleware(req, res, next) {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1]; // Format: "Bearer TOKENNYA"

    if (token == null) {
        return res.status(401).json({ message: 'Akses ditolak: Token tidak ditemukan.' });
    }

    jwt.verify(token, RAHASIA_TOKEN, (err, user) => {
        if (err) {
            return res.status(403).json({ message: 'Akses ditolak: Token tidak valid atau hangus.' });
        }
        
        // Simpan data user dari token ke request
        req.user = user; 
        next(); // Lanjutkan ke API yang dituju
    });
}

// ===========================================
// === API TERPROTEKSI (CONTOH: AMBIL PROFIL)
// ===========================================
// Perhatikan 'authMiddleware' dipasang di sini sebagai 'Satpam'
app.get('/api/profile/me', authMiddleware, async (req, res) => {
    try {
        // Kita bisa ambil ID pengguna dari token yang sudah diverifikasi 'Satpam'
        const userId = req.user.id;
        
        const connection = await mysql.createConnection(dbConfig);
        const [rows] = await connection.execute(
            'SELECT id, email, nama, role FROM users WHERE id = ?',
            [userId]
        );
        await connection.end();

        if (rows.length === 0) {
            return res.status(404).json({ message: 'Pengguna tidak ditemukan.' });
        }
        
        res.json(rows[0]); // Kirim data profil

    } catch (error) {
        console.error('Error di /api/profile/me:', error);
        res.status(500).json({ message: 'Terjadi kesalahan pada server.' });
    }
});

// ===========================================
// === Jalankan Server ===
// ===========================================
// Pastikan ini selalu berada di baris paling bawah file
const PORT = 3000;
app.listen(PORT, () => {
    console.log(`Server berjalan di http://localhost:${PORT}`);
    console.log('API siap di:');
    console.log(`  - (PUBLIC) POST http://localhost:${PORT}/api/register`);
    console.log(`  - (PUBLIC) GET  http://localhost:${PORT}/api/activate`);
    console.log(`  - (PUBLIC) POST http://localhost:${PORT}/api/login`);
    console.log(`  - (PROTECTED) GET http://localhost:${PORT}/api/profile/me`);
});
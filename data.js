var APP_DATA = {
  "scenes": [
    {
      "id": "0-outlet-entrance",
      "name": "Outlet Entrance",
      "levels": [
        {
          "tileSize": 256,
          "size": 256,
          "fallbackOnly": true
        },
        {
          "tileSize": 512,
          "size": 512
        },
        {
          "tileSize": 512,
          "size": 1024
        }
      ],
      "faceSize": 1000,
      "initialViewParameters": {
        "pitch": 0,
        "yaw": 0,
        "fov": 1.5707963267948966
      },
      "linkHotspots": [
        {
          "yaw": 0.15,
          "pitch": -0.05,
          "rotation": 0,
          "target": "1-entrance-lobby"
        }
      ],
      "infoHotspots": [],
      "materiHotspots": [
        {
          "id": "materi-0-outlet-entrance",
          "title": "Standar Tampilan Outlet",
          "text": "<p>Area depan outlet adalah kesan pertama yang dilihat pelanggan sebelum mereka memutuskan untuk masuk. Pastikan hal-hal berikut selalu terjaga:</p><ul><li>Signage dan logo outlet bersih, menyala penuh, dan tidak ada huruf yang mati.</li><li>Lantai area depan bebas dari sampah, tumpahan, atau jejak kaki basah.</li><li>Standing banner/promo terpasang rapi dan informasi harga selalu update.</li><li>Staff yang berjaga di depan menyapa dengan ramah dan berdiri tegak, bukan bersandar.</li></ul><p><em>Catatan: teks ini adalah contoh materi. Sesuaikan dengan SOP outlet Anda yang sebenarnya melalui CMS.</em></p>",
          "yaw": -0.55,
          "pitch": -0.12
        }
      ],
      "videoHotspots": [
        {
          "id": "video-0-outlet-entrance",
          "title": "Menyambut Pelanggan",
          "videoType": "file",
          "videoUrl": "videos/outlet-entrance.mp4",
          "description": "Contoh video (belum diisi) — ganti lewat CMS dengan video cara menyambut pelanggan yang baru datang ke outlet.",
          "yaw": 0.55,
          "pitch": -0.12
        }
      ],
      "quizHotspots": []
    },
    {
      "id": "1-entrance-lobby",
      "name": "Entrance Lobby",
      "levels": [
        {
          "tileSize": 256,
          "size": 256,
          "fallbackOnly": true
        },
        {
          "tileSize": 512,
          "size": 512
        },
        {
          "tileSize": 512,
          "size": 1024
        }
      ],
      "faceSize": 1000,
      "initialViewParameters": {
        "pitch": 0,
        "yaw": 0,
        "fov": 1.5707963267948966
      },
      "linkHotspots": [
        {
          "yaw": 0.15,
          "pitch": -0.05,
          "rotation": 0,
          "target": "2-cashier"
        }
      ],
      "infoHotspots": [],
      "materiHotspots": [
        {
          "id": "materi-1-entrance-lobby",
          "title": "Kenyamanan Area Tunggu & Kebersihan Meja",
          "text": "<p>Area lobby/tunggu adalah tempat pelanggan pertama kali menilai kenyamanan outlet. Perhatikan hal berikut:</p><ul><li>Meja dan kursi selalu bersih dan tertata rapi sebelum pelanggan duduk.</li><li>Alat makan (sendok, garpu, tisu) tersedia lengkap di setiap meja.</li><li>Pencahayaan dan suhu ruangan nyaman, tidak terlalu panas atau redup.</li><li>Staff proaktif menyapa dan mengarahkan pelanggan begitu mereka masuk.</li></ul><p><em>Catatan: teks ini adalah contoh materi. Sesuaikan dengan SOP outlet Anda yang sebenarnya melalui CMS.</em></p>",
          "yaw": -0.55,
          "pitch": -0.12
        }
      ],
      "videoHotspots": [
        {
          "id": "video-1-entrance-lobby",
          "title": "Mengarahkan Pelanggan ke Meja",
          "videoType": "file",
          "videoUrl": "videos/entrance-lobby.mp4",
          "description": "Contoh video (belum diisi) — ganti lewat CMS dengan video cara mengarahkan pelanggan ke meja yang tersedia.",
          "yaw": 0.55,
          "pitch": -0.12
        }
      ],
      "quizHotspots": []
    },
    {
      "id": "2-cashier",
      "name": "Cashier",
      "levels": [
        {
          "tileSize": 256,
          "size": 256,
          "fallbackOnly": true
        },
        {
          "tileSize": 512,
          "size": 512
        },
        {
          "tileSize": 512,
          "size": 1024
        }
      ],
      "faceSize": 1000,
      "initialViewParameters": {
        "pitch": 0,
        "yaw": 0,
        "fov": 1.5707963267948966
      },
      "linkHotspots": [
        {
          "yaw": 0.15,
          "pitch": -0.05,
          "rotation": 0,
          "target": "3-kitchen"
        }
      ],
      "infoHotspots": [],
      "materiHotspots": [
        {
          "id": "materi-2-cashier",
          "title": "SOP Transaksi di Kasir",
          "text": "<p>Kasir adalah titik krusial dalam pengalaman pelanggan. SOP dasar yang perlu dijalankan:</p><ul><li>Ucapkan salam, konfirmasi pesanan dengan jelas sebelum menekan bayar.</li><li>Informasikan promo/diskon yang sedang berlaku jika relevan.</li><li>Hitung kembalian dengan teliti dan serahkan struk kepada pelanggan.</li><li>Jaga kecepatan layanan terutama saat jam sibuk (peak hour).</li></ul><p><em>Catatan: teks ini adalah contoh materi. Sesuaikan dengan SOP outlet Anda yang sebenarnya melalui CMS.</em></p>",
          "yaw": -0.55,
          "pitch": -0.12
        }
      ],
      "videoHotspots": [
        {
          "id": "video-2-cashier",
          "title": "Proses Pemesanan & Pembayaran",
          "videoType": "file",
          "videoUrl": "videos/cashier.mp4",
          "description": "Contoh video (belum diisi) — ganti lewat CMS dengan video demo transaksi di kasir dari awal sampai selesai.",
          "yaw": 0.55,
          "pitch": -0.12
        }
      ],
      "quizHotspots": []
    },
    {
      "id": "3-kitchen",
      "name": "Kitchen",
      "levels": [
        {
          "tileSize": 256,
          "size": 256,
          "fallbackOnly": true
        },
        {
          "tileSize": 512,
          "size": 512
        },
        {
          "tileSize": 512,
          "size": 1024
        }
      ],
      "faceSize": 1000,
      "initialViewParameters": {
        "pitch": 0,
        "yaw": 0,
        "fov": 1.5707963267948966
      },
      "linkHotspots": [
        {
          "yaw": 0.15,
          "pitch": -0.05,
          "rotation": 0,
          "target": "4-dining-area"
        }
      ],
      "infoHotspots": [],
      "materiHotspots": [
        {
          "id": "materi-3-kitchen",
          "title": "Kebersihan & Keamanan Dapur",
          "text": "<p>Dapur adalah jantung operasional outlet. Standar kebersihan dan keamanan wajib dijaga setiap saat:</p><ul><li>Gunakan APD (sarung tangan, apron, penutup kepala) sesuai standar higiene.</li><li>Pisahkan talenan dan peralatan untuk bahan mentah dan bahan matang.</li><li>Perhatikan suhu penyimpanan bahan (chiller/freezer) sesuai ketentuan.</li><li>Bersihkan area masak segera setelah digunakan untuk mencegah kontaminasi silang.</li></ul><p><em>Catatan: teks ini adalah contoh materi. Sesuaikan dengan SOP outlet Anda yang sebenarnya melalui CMS.</em></p>",
          "yaw": -0.55,
          "pitch": -0.12
        }
      ],
      "videoHotspots": [
        {
          "id": "video-3-kitchen",
          "title": "Proses Memasak Sesuai Standar",
          "videoType": "file",
          "videoUrl": "videos/kitchen.mp4",
          "description": "Contoh video (belum diisi) — ganti lewat CMS dengan video proses memasak sesuai standar resep.",
          "yaw": 0.55,
          "pitch": -0.12
        }
      ],
      "quizHotspots": []
    },
    {
      "id": "4-dining-area",
      "name": "Dining Area",
      "levels": [
        {
          "tileSize": 256,
          "size": 256,
          "fallbackOnly": true
        },
        {
          "tileSize": 512,
          "size": 512
        },
        {
          "tileSize": 512,
          "size": 1024
        }
      ],
      "faceSize": 1000,
      "initialViewParameters": {
        "pitch": 0,
        "yaw": 0,
        "fov": 1.5707963267948966
      },
      "linkHotspots": [],
      "infoHotspots": [],
      "materiHotspots": [
        {
          "id": "materi-4-dining-area",
          "title": "Kenyamanan & Kebersihan Area Makan",
          "text": "<p>Area makan adalah tempat pelanggan menghabiskan waktu paling lama. Jaga kualitas pengalaman mereka dengan:</p><ul><li>Clear table (bersihkan piring kotor) secepatnya setelah pelanggan selesai makan.</li><li>Lap meja dan susun ulang kursi setiap kali meja kosong.</li><li>Sesekali tanyakan kepuasan pelanggan terhadap makanan dan pelayanan.</li><li>Jaga volume suara dan kebersihan area agar tetap nyaman untuk semua pelanggan.</li></ul><p><em>Catatan: teks ini adalah contoh materi. Sesuaikan dengan SOP outlet Anda yang sebenarnya melalui CMS.</em></p>",
          "yaw": -0.55,
          "pitch": -0.12
        }
      ],
      "videoHotspots": [
        {
          "id": "video-4-dining-area",
          "title": "Pelayanan di Meja Makan",
          "videoType": "file",
          "videoUrl": "videos/dining-area.mp4",
          "description": "Contoh video (belum diisi) — ganti lewat CMS dengan video contoh pelayanan yang baik di meja makan.",
          "yaw": 0.55,
          "pitch": -0.12
        }
      ],
      "quizHotspots": [
        {
          "id": "quiz-final",
          "title": "Quiz Akhir: Standar Pelayanan Outlet",
          "passMark": 70,
          "yaw": 0.15,
          "pitch": -0.05,
          "questions": [
            {
              "id": "q1",
              "text": "Apa yang paling penting dijaga di area depan outlet agar memberi kesan pertama yang baik?",
              "choices": [
                "Signage menyala penuh dan lantai bersih dari sampah/tumpahan",
                "Musik diputar sekeras mungkin",
                "Pintu selalu tertutup rapat",
                "Lampu dimatikan agar hemat listrik"
              ],
              "correctIndex": 0
            },
            {
              "id": "q2",
              "text": "Apa yang sebaiknya dilakukan staff saat pelanggan baru masuk ke area lobby/tunggu?",
              "choices": [
                "Mengabaikan sampai pelanggan bertanya duluan",
                "Proaktif menyapa dan mengarahkan ke meja yang tersedia",
                "Meminta pelanggan menunggu di luar outlet",
                "Langsung memberikan struk pembayaran"
              ],
              "correctIndex": 1
            },
            {
              "id": "q3",
              "text": "Saat melayani transaksi di kasir, apa yang harus diperhatikan dengan teliti?",
              "choices": [
                "Warna seragam staff lain",
                "Konfirmasi pesanan dan menghitung kembalian dengan benar",
                "Jumlah pelanggan yang mengantre di belakang",
                "Suhu ruangan kasir"
              ],
              "correctIndex": 1
            },
            {
              "id": "q4",
              "text": "Mengapa penggunaan APD dan pemisahan talenan bahan mentah/matang penting di dapur?",
              "choices": [
                "Agar dapur terlihat lebih rapi saat difoto",
                "Untuk mencegah kontaminasi silang dan menjaga keamanan pangan",
                "Karena diwajibkan oleh desainer interior",
                "Supaya proses masak terlihat lebih profesional saja"
              ],
              "correctIndex": 1
            },
            {
              "id": "q5",
              "text": "Apa yang sebaiknya dilakukan staff terhadap meja pelanggan yang baru selesai makan?",
              "choices": [
                "Membiarkannya sampai pelanggan lain komplain",
                "Clear table secepatnya lalu lap dan rapikan meja",
                "Menunggu shift berikutnya untuk membersihkan",
                "Meminta pelanggan membereskan sendiri"
              ],
              "correctIndex": 1
            }
          ]
        }
      ]
    }
  ],
  "name": "Project Title",
  "settings": {
    "mouseViewMode": "drag",
    "autorotateEnabled": true,
    "fullscreenButton": true,
    "viewControlButtons": false
  }
};

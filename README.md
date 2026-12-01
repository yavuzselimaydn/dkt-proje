# DilDedektifi

DilDedektifi, 11 görselli Türkçe dil örnekleme oturumlarını Mac üzerinde yerel olarak yürütür. Oturumlar ve üç DKT değerlendirmesi SQLite'a kaydedilir. Sonuçlar ve soru bazlı puanlar Excel'e aktarılabilir.

## İlk açılış

Node.js 24 LTS (en az 24.15) ile proje klasöründe aşağıdaki komutları çalıştırın.

```sh
npm ci
npm run build
npm start
```

[DilDedektifi’ni açın](http://127.0.0.1:3000). `npm start` sentetik deneme veritabanını açar. Terminalde `Ctrl+C` web sunucusunu ve puanlama işçisini durdurur.

Makinedeki varsayılan Node daha eskiyse Node 24'ü sistem genelinde değiştirmeden de çalıştırabilirsiniz.

```sh
npm exec --yes --package=node@24.23.0 -- npm ci
npm exec --yes --package=node@24.23.0 -- npm run build
npm exec --yes --package=node@24.23.0 -- npm start
```

Uygulamanın portunu değiştirmek için örneğin `DKT_PORT=3001 npm start` kullanın.

## Sentetik deneme ve araştırma

- **Deneme.** Deneme kaydı `data/demo.sqlite` dosyasına gider. API anahtarı boşsa **Simülasyon** puanları üretilir. Gerçek entegrasyonu sentetik yanıtlarla denemek için `.env.example` dosyasından `.env` oluşturun, `OPENAI_API_KEY` değerini yazın ve uygulamayı yeniden başlatın. Bundan sonra yeni deneme oturumları gerçek API ile puanlanır. Mevcut simülasyon kayıtlarının kaynağı korunur.
- **Araştırma.** `npm run study` ayrı `data/study.sqlite` dosyasını açar. Yeni araştırma oturumu için mevcut 11 maddelik puan anahtarını aşağıdaki biçimde aktarın. Gerçek çocuk verisinin gönderimi için OpenAI projesindeki **Zero Data Retention** ayarını doğrulayın ve aynı projeye ait API anahtarı ile `OPENAI_ZDR_CONFIRMED=true` değerini `.env` dosyasına girin. Bu yapılandırma hazır olana kadar araştırma oturumları ve DKT değerlendirmeleri yerelde çalışır, AI işleri bekler. [OpenAI 18 yaş altı API kılavuzu](https://developers.openai.com/api/docs/guides/safety-checks/under-18-api-guidance) · [API veri kontrolleri](https://developers.openai.com/api/docs/guides/your-data)
- **Gönderim kopyası.** Bitirme ekranında yanıt kopyasındaki ad ve diğer kimlik bilgilerini temizleyin. Gönderimde oturumun çalışma kodu, onayladığınız yanıt kopyaları, görev durumları ve özgün görseller yer alır. Yaş, onam, uygulayıcı bilgisi, özgün yanıt ve uygulayıcı notu yerelde kalır. Bir çalışma kodu oluştururken adı, doğum tarihini veya başka bir kimlik bilgisini kullanmayın.

### Mevcut puan anahtarını bağlama

Puan anahtarını `data/study-rubric.json` konumuna koyup `.env` içinde `STUDY_RUBRIC_FILE=data/study-rubric.json` olarak gösterin. Üst düzey alanlar `version` ve `tasks` olmalıdır. `tasks` altında `"01"`–`"11"` kimliklerinin her biri bulunmalıdır. Bir madde şu alanları alır.

```json
{
  "criteria": {
    "0": "Puan anahtarındaki 0 ölçütü",
    "1": "Puan anahtarındaki 1 ölçütü",
    "2": "Puan anahtarındaki 2 ölçütü"
  },
  "instructions": "Varsa uygulamaya özgü yönerge",
  "requiresPhonetic": false,
  "requiresTarget": false,
  "examples": ["Varsa anahtarın örnek yanıtı"]
}
```

`criteria` zorunludur. Diğer alanlar anahtarda karşılığı varsa eklenir. Şeklin tamamı için sentetik [deneme yapılandırmasına](config/rubrics/demo.json) bakın. Araştırma anahtarını `npm run verify:rubric -- data/study-rubric.json` ile doğrulayın. Anahtar değiştiğinde yeni bir `version` kullanın. Oturum kapatılsa veya anahtar dosyası değişse bile oturumda kullanılan sürüm yerel kayıtta saklanır.

## Oturumlar ve puanlar

1. **Hazırlık** bölümünde katılımcı kodunu, yaşı, uygulayıcı kodunu ve iki katılım onayını girin. Önceki yarım oturumlar aynı bölümde açılır.
2. **Görevler** bölümünde 11 görseli sırayla gösterin. Her soruda **Çocuğun yanıtı**, **Uygulayıcı notu** ve **Görev durumu** alanları bulunur. Çocuğun ifadesini ve varsa puanlama için gerekli bağlamı yanıt kutusuna yazın. Uygulayıcı notu yerel kayıtta kalır. Yeterli fırsat sonrası yanıtsızlık **0** puan alır. **Atlandı** ve **Gözlem eksik** puansız görünür.
3. **Uzmanlar** bölümünde DKT profilini, ardından kapatılmış oturumu seçin. Her uzman kendi puanını görür ve soru anahtarını ilgili maddede açabilir. **Değerlendirmeyi Kaydet** katılımcı listesine döner.
4. **Sonuçlar** bölümünde toplamları karşılaştırın veya bir katılımcının soru detaylarını açın. Her toplam 11 sayısal puanla hesaplanır. Uzman ortalaması üç puan da hazır olduğunda görünür. **Excel’i indir** iki sayfalı bir çalışma kitabı oluşturur.

## Yerel yedekleme

Çalışan SQLite dosyasının tutarlı bir kopyasını almak için `backup` komutunu kullanın. Yedeği geri yüklerken farklı ve yeni bir hedef seçin.

```sh
npm run backup -- study
npm run restore -- backups/study-TARIH.sqlite data/study-restored.sqlite
DKT_DB_PATH=data/study-restored.sqlite npm run study
```

Yedekleme için `demo` modu da kullanılabilir. Varsayılan dosya yerine başka bir dosya açtıysanız yedekleme komutuna da aynı `DKT_DB_PATH` değerini verin. Geri yüklenen dosyayı ait olduğu modda açın.

## Doğrulama

```sh
npm run check
npm run verify:assets
npm test
npx playwright install chromium
npm run test:browser
```

`npm run verify:assets -- /tam/yol/prototip.html` komutu 11 JPEG'i, başlığı, alan etiketini ve yönergeyi doğrudan kaynak HTML ile karşılaştırır. Tarayıcı testleri üretim derlemesini ve ayrı bir geçici deneme veritabanını kullanır.

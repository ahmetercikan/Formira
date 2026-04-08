---
name: technical-bridge-ui
description: Jira, 4me gibi sistemler arası entegrasyon, veri haritalama (mapping) ve konfigürasyon panelleri için yüksek performanslı, "utility-first" arayüzler tasarlar. Karmaşık veri yapılarını (JSON, Webhooks) temiz ve modüler bir dille sunar.
---

# Technical Bridge & Config UI Standard

Bu yetenek, teknik kullanıcıların (DevOps, Sistem Admin) karmaşık konfigürasyonları hatasız yapmasını sağlayan "Endüstriyel Verimlilik" odaklı bir tasarım dilini uygular.

## 1. Görsel Dil ve Atmosfer
- **Monospace Dominance**: Kritik veriler, ID'ler ve konfigürasyon değerleri için mutlaka `JetBrains Mono` veya `IBM Plex Mono` gibi okunaklı monospace fontlar kullan.
- **Subtle Grids**: Arka planda verimlilik hissi uyandıran çok ince (opacity: 0.05) milimetrik kağıt (grid) dokusu kullan.
- **Status Indicators**: Entegrasyon durumları için (Active, Error, Syncing) "Glow" efektli küçük LED benzeri göstergeler tasarla.

## 2. Fonksiyonel Bileşen Kuralları
- **Mapping Interface**: Jira field'ları ile 4me field'larını eşleştirirken "sürükle-bırak" yerine net, çizgisel ve bağlantı noktaları belirgin (Node-based) bir yapı kur.
- **Ghost Inputs**: Form alanlarında odaklanılmamış (inactive) durumdayken çerçevesiz, sadece hover ile belirginleşen minimal inputlar kullan.
- **Code Snippets**: Webhook veya API konfigürasyonlarını her zaman syntax-highlighting içeren, kopyalanabilir bloklar içinde sun.

## 3. Etkileşim Tasarımı (High-Precision)
- **Command Palette**: Kullanıcıların ayarlara hızlı erişmesi için `Cmd+K` (veya `Ctrl+K`) arama menüsü kurgula.
- **Micro-Transitions**: Bir ayar kaydedildiğinde veya test edildiğinde (Test Connection), kullanıcıyı bekleten değil, işlemin arka planda yürüdüğünü gösteren lineer progres barlar kullan.
- **Validation Feedback**: Hatalı konfigürasyonlarda tüm ekranı kırmızı yapmak yerine, sadece ilgili satırı "Warning Orange" (#ff9f1c) tonuyla ve teknik bir hata koduyla vurgula.

## 4. Teknik Stack Tercihi
- **Layout**: CSS Grid ile her kolonun genişliğinin kullanıcı tarafından ayarlanabildiği (Resizable) tablolar.
- **Icons**: Lucide-React veya Phosphor Icons (Thin/Light weight).
- **Theme**: Varsayılan olarak "Deep Dark" (#0a0a0a), ikincil olarak "Industrial White" (#f5f5f5).

## Uygulama Stratejisi
Kullanıcı bir entegrasyon ayarı ekranı istediğinde:
1. Önce "Source" (Jira) ve "Target" (4me) bağlantı durumunu üstte göster.
2. Orta alanda "Mapping" tablosunu net çizgilerle sun.
3. Sağ panelde ise "Live Preview" (Json örneği) veya "Log History" bölmesi ekle.
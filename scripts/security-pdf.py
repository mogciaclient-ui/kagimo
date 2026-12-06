from pathlib import Path
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
from reportlab.lib.colors import HexColor
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import Paragraph

pdfmetrics.registerFont(UnicodeCIDFont('HeiseiKakuGo-W5'))
OUT = Path('output/pdf/kagimo-security.pdf')
OUT.parent.mkdir(parents=True, exist_ok=True)
c = canvas.Canvas(str(OUT), pagesize=(595.28, 841.89))
c.setTitle('kagimo. セキュリティ設計と運用準備')
c.setAuthor('MOGCIA / kagimo.')
INK = HexColor('#1A1A1A')
BLUE = HexColor('#2B59FF')
GRAY = HexColor('#777972')
LINE = HexColor('#E1E1DC')
style = ParagraphStyle('Body', fontName='HeiseiKakuGo-W5', fontSize=10, leading=18, textColor=INK, wordWrap='CJK')

def para(text, y, width=491, size=10, color=INK):
    s = ParagraphStyle('P', parent=style, fontSize=size, textColor=color)
    p = Paragraph(text, s)
    _, height = p.wrap(width, 1000)
    p.drawOn(c, 52, y-height)
    return y-height

def page(number, label, title, subtitle):
    c.setFillColor(INK)
    c.setFont('Helvetica-Bold', 26)
    c.drawString(52, 785, 'kagimo')
    c.setFillColor(BLUE)
    c.drawString(148, 785, '.')
    c.setFont('Helvetica', 8)
    c.drawRightString(543, 792, 'SECURITY & OPERATIONS / 2026.12.06')
    c.setStrokeColor(LINE)
    c.line(52, 762, 543, 762)
    c.setFillColor(BLUE)
    c.setFont('Helvetica', 9)
    c.drawString(52, 733, label)
    para(title, 709, size=23)
    para(subtitle, 661, size=10, color=GRAY)
    c.setStrokeColor(LINE)
    c.line(52, 62, 543, 62)
    c.setFillColor(GRAY)
    c.setFont('Helvetica', 8)
    c.drawString(52, 44, 'MOGCIA / kagimo. / Implementation review')
    c.drawRightString(543, 44, f'{number:02d} / 03')

def block(n, title, text, y):
    c.setFillColor(BLUE)
    c.setFont('Helvetica', 10)
    c.drawString(52, y-12, n)
    p = Paragraph(title, ParagraphStyle('H', parent=style, fontSize=13, leading=20))
    _, h = p.wrap(458, 100)
    p.drawOn(c, 85, y-h)
    y = para(text, y-29, size=10)
    return y-24

page(1, '01 / AUTHENTICATION FLOW', 'ひとつの鍵で、安全につなぐ。', '対象：Step 1 の実装。運用開始前の設計・確認資料です。')
y=614
y=block('01','招待から端末を登録', '管理者が招待メールを送信します。招待は72時間・1回限り。PCからスマホへ渡す登録用QRは5分・1回限りです。パスキーはSimpleWebAuthnで検証し、本人確認を必須にします。',y)
y=block('02','PCの要求を、スマホで確認', 'PCには60秒有効のQRと2桁の番号を表示します。スマホにはSignal.、PC・ブラウザ、おおよその場所、番号候補3つを表示します。場所の連携は未設定のため、特定できない旨を表示します。',y)
y=block('03','番号照合と、毎回の本人確認', '番号を間違えた要求は直ちに無効化します。正しい番号の選択後、パスキーで本人確認します。「自分じゃない」も要求を無効化します。承認だけではPCのログインは完了しません。',y)
y=block('04','要求を作ったPCだけが引き換える', 'PCのHttpOnly Cookieの秘密を照合し、承認から30秒以内に1回だけ引き換えます。PCへの状態通知は2秒間隔の問い合わせを利用します。DBの条件付き更新で二重利用を防ぎます。',y)
y=block('05','Signal. へ標準プロトコルで受け渡す', 'oidc-providerを使い、認可コード方式とPKCE S256でkagimo. ID、名前、メール、会社と役割を渡します。ID／アクセストークンの有効期限は10分です。Signal. 本体の接続作業は別途必要です。',y)
c.showPage()

page(2, '02 / CONTROLS', '最初の版に組み込んだ対策。', '独自の暗号方式を作らず、WebAuthnとOpenID Connectのライブラリに委譲します。')
y=614
for n,title,text in [
 ('01','秘密をそのまま保存しない','招待・QR・PC・セッションの秘密はハッシュでDBに保存します。招待URLはメール送信時にだけ組み立て、送信キューにも残しません。WebAuthnの認証チャレンジは短い期限で1回だけ利用します。'),
 ('02','アクセスをサーバー側で判定','管理操作では会社の管理者権限と直前10分以内の本人確認を確認します。所属・利用権限・鍵の失効をログイン承認と引き換えでも確認します。書き込みAPIはOriginを照合します。'),
 ('03','セッションと鍵を停止できる','PCは無操作2時間・最大12時間。管理画面は無操作30分・本人確認から最大4時間。スマホは30日。端末追加は新しい鍵の作成後に元の端末で再認証し、許可して初めて有効になります。'),
 ('04','試行回数と操作を記録','要求作成・招待・認証にDB共有の回数制限を設けます。成功・拒否・期限切れ・招待・鍵の変更を記録し、鍵のカウンター異常は記録・通知します。同期パスキーを一律停止しません。'),
 ('05','通知と定期的な清掃','本人を特定できる拒否は本人と会社管理者へ通知します。未ログインの拒否は通知先を特定できないため、要求の無効化と記録までです。maintenanceジョブで通知送信と30日を過ぎた要求の削除を行います。'),
]: y=block(n,title,text,y)
c.showPage()

page(3, '03 / RELEASE READINESS', '本番へ進める前の確認。', '実装があることと、本番環境で運用できることを分けて確認します。')
y=614
y=block('01','ローカル検証の対象','DB制約と状態遷移、Cookieの改ざん検知、別ブラウザからの引き換え拒否、外部Originの拒否、仮想認証器によるWebAuthn登録とQR承認、OIDC認可コードの発行・PKCE交換を自動テストします。実機の顔認証・指紋認証とメール配信の確認は未実施です。',y)
y=block('02','本番インフラとドメイン','kagimo.appのDNSとHTTPS、Cloud Run、Cloud SQL、Resendの送信ドメイン・鍵、OIDC署名鍵とCookie署名鍵を設定します。秘密はSecret Manager等に保管します。DBのバックアップ、監視、定期ジョブも運用前に設定します。',y)
y=block('03','Signal. 側にも必要な実装','Signal. のコールバックでstate・nonce・PKCE、Issuer・audience・署名・期限を検証します。無操作2時間／最大12時間のセッション、10分ごとの権限再確認、重要操作前の再認証はSignal. 側でも実装します。',y)
y=block('04','現時点の制約','スマホのみの設定は端末種別判定に反映しますが、User-Agentは偽装でき、同期パスキーの物理的な端末を厳密には証明できません。地理情報は未連携です。バックチャネルログアウト、会社全体の管理UI、複数会社をまたぐ既存IDへの追加招待は未実装です。',y)
y=block('05','運用開始の判断','実サービス接続・実機検証・権限の分離・復旧手順・負荷試験・独立したセキュリティレビューを終えてから本番運用に進みます。本資料は実装内容を整理したもので、セキュリティ認証や監査の合格証明ではありません。',y)
c.save()
print(OUT)

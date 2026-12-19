import io, sys
from email.message import EmailMessage
from email.utils import make_msgid
from reportlab.pdfgen import canvas
from docx import Document
from PIL import Image, ImageDraw

out = sys.argv[1]

# PDF
b = io.BytesIO(); c = canvas.Canvas(b)
c.setFont("Helvetica-Bold", 24); c.drawString(72, 750, "Invoice #1042")
c.setFont("Helvetica", 12); c.drawString(72, 720, "Sample PDF attachment for EML Viewer.")
c.showPage(); c.drawString(72, 750, "Page 2"); c.save(); pdf = b.getvalue()

# DOCX
d = Document(); d.add_heading("Quarterly report", 1)
d.add_paragraph("This is a sample Word document attached to the test email.")
t = d.add_table(rows=2, cols=2); t.style = "Table Grid"
for i, row in enumerate([["Region", "Sales"], ["North", "1,200"]]):
    for j, v in enumerate(row): t.cell(i, j).text = v
b = io.BytesIO(); d.save(b); docx = b.getvalue()

def png(color, text, size=(320, 160)):
    im = Image.new("RGB", size, color); dr = ImageDraw.Draw(im); dr.text((20, 70), text, fill="white")
    b = io.BytesIO(); im.save(b, "PNG"); return b.getvalue()

logo_cid = make_msgid(domain="example.com")
m = EmailMessage()
m["Return-Path"] = "<bounce@mailer-service.net>"
m["Received"] = "from mx.example.org (mx.example.org [203.0.113.5]) by mail.receiver.test with ESMTPS id abc123 for <alice@receiver.test>; Thu, 17 Dec 2026 10:15:09 +0000"
m["Received"] = "from smtp.mailer-service.net (smtp.mailer-service.net [198.51.100.7]) by mx.example.org with ESMTP id xyz; Thu, 17 Dec 2026 10:15:02 +0000"
m["Authentication-Results"] = "mail.receiver.test; spf=pass smtp.mailfrom=mailer-service.net; dkim=pass header.d=example.com; dmarc=fail (p=quarantine) header.from=example.com"
m["From"] = '"billing@yourbank.com" <billing@example.com>'
m["Reply-To"] = "payments@other-domain.test"
m["To"] = "Alice <alice@receiver.test>"
m["Subject"] = "Your invoice is ready ✓"
m["Date"] = "Thu, 17 Dec 2026 10:15:00 +0000"
m["Message-ID"] = make_msgid(domain="example.com")
m.set_content("Hello Alice,\n\nYour invoice is attached. Pay at https://pay.example.com/invoice/1042\n")
html = f"""<html><head><meta http-equiv="refresh" content="0;url=https://evil.test/">
<script>alert('xss')</script><style>body{{font-family:Georgia,serif}} .hero{{background:#0b3d91;color:#fff;padding:16px}}</style></head>
<body><div class="hero"><img src="cid:{logo_cid[1:-1]}" alt="logo" width="160"> <h2>Your invoice is ready</h2></div>
<p>Hello Alice,</p><p>Please review the attached invoice and report.</p>
<p><a href="https://phish.evil.test/login">https://www.yourbank.com/login</a></p>
<p><a href="https://pay.example.com/invoice/1042">View invoice</a></p>
<img src="https://tracker.test/pixel.gif?id=42" width="1" height="1">
<img src="x" onerror="alert(1)">
</body></html>"""
m.add_alternative(html, subtype="html")
m.get_payload()[1].add_related(png("#f2a900", "LOGO (inline cid image)", (160, 60)), "image", "png", cid=logo_cid)
m.add_attachment(pdf, maintype="application", subtype="pdf", filename="invoice-1042.pdf")
m.add_attachment(docx, maintype="application", subtype="vnd.openxmlformats-officedocument.wordprocessingml.document", filename="report.docx")
m.add_attachment(png("#1f7a4d", "Attached photo"), maintype="image", subtype="png", filename="photo.png")
open(out, "wb").write(bytes(m))

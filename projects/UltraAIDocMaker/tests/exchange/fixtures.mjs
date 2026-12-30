// Inert, synthetic test inputs only. All institution codes are 0000000.
export const pubdoc = `<?xml version="1.0" encoding="UTF-8"?>
<!-- 0000000 NOT FOR EXCHANGE -->
<pubdoc>
  <head><organ>가온시</organ><receiptinfo>
    <recipient refer="true"><rec>해든군수, 가온시장</rec></recipient><via>가온과</via>
  </receiptinfo></head>
  <body separate="false"><title>가온시 시험</title><content>
    <p align="adjust">앞<b>가<i>나</i></b><u>다</u><sub>1</sub><sup>2</sup><a href="https://example.invalid">끝</a></p>
    <ul><li>하나</li></ul><ol><li>둘</li></ol>
    <table align="adjust"><caption>표 제목</caption><colgroup><col/><col/></colgroup>
      <thead><tr><th id="top" colspan="2" scope="colgroup">구분</th></tr></thead>
      <tfoot><tr><td colspan="2">합계</td></tr></tfoot>
      <tbody><tr><td headers="top" rowspan="2" align="justify">가</td>
        <td><p>나</p><table><tr><td>안</td></tr></table>다</td></tr>
        <tr><td>라</td></tr></tbody>
    </table>
    <p>끝.</p>
  </content></body>
  <foot>
    <sendername>가온시장</sendername><seal omit="true"/>
    <approvalinfo>
      <approval order="final"><signposition>시험</signposition><type>시험</type><name>가온인</name><date/><time/></approval>
      <assist order="1"><signposition>시험</signposition><type>시험</type><name>해든인</name><date/></assist>
    </approvalinfo>
    <processinfo><regnumber regnumbercode="0000000000000">시험</regnumber><enforcedate/>
      <receipt><number/><date/><time/></receipt></processinfo>
    <sendinfo><zipcode>00000</zipcode><address>가온시</address><homeurl/>
      <telephone>000-0000-0000</telephone><fax>000-0000-0000</fax><email/>
      <publication code="1NNNNNNNN">공개</publication>
    </sendinfo>
    <campaign><headcampaign>가</headcampaign><footcampaign>나</footcampaign></campaign>
  </foot>
  <attach><title>시험.txt</title><title>가온시.txt</title></attach>
</pubdoc>`;

export const images = pubdoc
  .replace('<seal omit="true"/>', '<seal><img src="seal.gif" alt=""/></seal>')
  .replace('<name>가온인', '<signimage><img src="sign.gif" alt=""/></signimage><name>가온인')
  .replace('</sendinfo>', '<symbol><img src="symbol.gif" alt=""/></symbol><logo><img src="logo.gif" alt=""/></logo></sendinfo>');

export const pack = `<?xml version="1.0" encoding="EUC-KR"?>
<!-- 0000000 NOT FOR EXCHANGE -->
<pack filename="000000000000002000010100000001.xml">
  <header>
    <send-orgcode>0000000</send-orgcode><send-id>0000000</send-id>
    <send-name>sKG/wr3D</send-name><receive-id>0000000;0000000</receive-id>
    <date>2000-01-01 00:00:00</date><title>sKG/wr3DIL3Dx+g=</title>
    <doc-id>TEST</doc-id><doc-type type="normal-resend" dept="sKG/wrD6" name="sKG/wsDO"/>
    <send-gw>vcPH6A==</send-gw><dtd-version>2.0</dtd-version><xsl-version>2.0</xsl-version>
  </header>
  <contents>
    <content content-role="attach" filename="sKG/wr3DLnR4dA==" content-type="text/plain" charset="EUC-KR">s7u/6w==</content>
  </contents>
</pack>`;

export const exchangepack = `<?xml version="1.0" encoding="utf-8"?>
<!-- 0000000 NOT FOR EXCHANGE -->
<exchangepack filename="test00000000000000000000000000000002000010100000000000.xml">
  <header>
    <server><sendserverid>000000000000</sendserverid><receiveserverid>000000000000</receiveserverid></server>
    <sender><organ><orgname orgcode="0000000">6rCA7Jio7Iuc</orgname>
      <deptname deptcode="0000000">6rCA7Jio6rO8</deptname></organ>
      <sendkey>test</sendkey><username>6rCA7Jio7J24</username><userposition>7Iuc7ZeY</userposition><email/></sender>
    <receiver><organ><orgname orgcode="0000000">7ZW065Og6rWw</orgname>
      <deptname deptcode="0000000">7Iuc7ZeY</deptname></organ><recvkey>test</recvkey></receiver>
    <sendersystemname>7Iuc7ZeY</sendersystemname>
    <exchangetype><maintype>0000000</maintype><subtype>test</subtype></exchangetype>
    <doctype>receive</doctype><date>2000-01-01 00:00:00</date><administrativenum>TEST</administrativenum>
    <title>6rCA7Jio7IucIOyLnO2XmA==</title>
    <addenda><addendum Name="67O07KGw" comment="7ISk66qF">내용</addendum>
      <addendum Name="7Iuc7ZeY" comment="7ISk66qF">추가</addendum></addenda>
  </header>
  <contents><content content-role="body" filename="dGVzdC50eHQ=" modify="non">64K07Jqp</content></contents>
</exchangepack>`;

export const approval = `<?xml version="1.0" encoding="UTF-8"?>
<!-- 0000000 NOT FOR EXCHANGE -->
<pack filename="test0000000000000000000000002000010100000000000.xml">
  <header><type doc-type="receive"/><date>2000-01-01 00:00:00</date>
    <sender>000000000000</sender><receiver>000000000000</receiver>
    <sender_userid>test</sender_userid><receiver_userid>test</receiver_userid>
    <sender_orgname>6rCA7Jio7Iuc</sender_orgname><sender_systemname>7Iuc7ZeY</sender_systemname>
    <administrative_num>TEST</administrative_num>
  </header><contents/>
</pack>`;

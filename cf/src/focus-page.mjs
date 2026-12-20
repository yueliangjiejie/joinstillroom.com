// Render the first screen in the same language as the garden, before JS loads.
const words = {
  zh: ['庭院番茄钟','专注','短休','长休','开始专注','开始休息','暂停','继续','重置','跳过','音景','设置','全屏','退出全屏','月下听澜','走进庭院','第 # 轮','静音','鸟鸣','溪水','音量','结束轻磬','计时时长（分钟）','保存','关闭','切换将重置当前计时，继续吗？','专注结束','休息结束','请轻点重试播放','语言','自定义','专注于当下，伴着庭院鸟鸣与溪水，用番茄钟安排专注和休息。'],
  en: ['Free Online Pomodoro Timer','Focus','Short break','Long break','Start focus','Start break','Pause','Resume','Reset','Skip','Sounds','Settings','Full screen','Exit full screen','Moonlit Waters','Enter the garden','Round #','Silent','Birdsong','Stream','Volume','End chime','Duration (minutes)','Save','Close','Reset the current timer and continue?','Focus complete','Break complete','Tap to retry audio','Language','Custom','Start a 25-minute focus session with a 5-minute break, or try 50/10. Study in a quiet garden with optional birdsong and stream sounds. No sign-up.'],
  ko: ['정원 뽀모도로 타이머','집중','짧은 휴식','긴 휴식','집중 시작','휴식 시작','일시 정지','계속','초기화','건너뛰기','소리','설정','전체 화면','전체 화면 종료','달빛 물결','정원으로','#회차','무음','새소리','시냇물','음량','종료 종소리','시간 설정 (분)','저장','닫기','현재 타이머를 초기화할까요?','집중 완료','휴식 완료','눌러서 다시 재생','언어','직접 설정','새소리와 시냇물이 함께하는 정원에서 집중과 휴식 시간을 설정해 보세요.'],
  ja: ['庭園ポモドーロタイマー','集中','小休憩','長い休憩','集中を始める','休憩を始める','一時停止','再開','リセット','スキップ','環境音','設定','全画面','全画面を終了','月下の水音','庭園に入る','第 # 回','消音','鳥の声','せせらぎ','音量','終了の鐘','時間設定（分）','保存','閉じる','今のタイマーをリセットしますか？','集中終了','休憩終了','タップして再生を再試行','言語','カスタム','鳥の声とせせらぎの庭園で、集中と休憩を繰り返すポモドーロタイマー。'],
  vi: ['Đồng hồ Pomodoro trong vườn','Tập trung','Nghỉ ngắn','Nghỉ dài','Bắt đầu','Nghỉ ngơi','Tạm dừng','Tiếp tục','Đặt lại','Bỏ qua','Âm thanh','Cài đặt','Toàn màn hình','Thoát toàn màn hình','Sóng trăng','Vào vườn','Vòng #','Tắt tiếng','Tiếng chim','Tiếng suối','Âm lượng','Chuông kết thúc','Thời lượng (phút)','Lưu','Đóng','Đặt lại bộ đếm hiện tại?','Đã tập trung xong','Đã nghỉ xong','Chạm để thử lại âm thanh','Ngôn ngữ','Tùy chỉnh','Tập trung và nghỉ ngơi trong khu vườn với tiếng chim và tiếng suối cùng đồng hồ Pomodoro.'],
  th: ['นาฬิกาโพโมโดโรในสวน','สมาธิ','พักสั้น','พักยาว','เริ่มสมาธิ','เริ่มพัก','หยุดชั่วคราว','ต่อ','ตั้งใหม่','ข้าม','เสียง','ตั้งค่า','เต็มจอ','ออกจากเต็มจอ','ระลอกแสงจันทร์','เข้าสวน','รอบที่ #','ปิดเสียง','เสียงนก','ลำธาร','ระดับเสียง','เสียงระฆังเมื่อจบ','ระยะเวลา (นาที)','บันทึก','ปิด','เริ่มจับเวลาใหม่หรือไม่','จบช่วงสมาธิ','จบช่วงพัก','แตะเพื่อลองเล่นเสียงอีกครั้ง','ภาษา','กำหนดเอง','จับเวลาโฟกัสและพักผ่อนในสวนท่ามกลางเสียงนกและลำธาร']
};
const keys = 'title focus short long start rest pause resume reset skip sounds settings full exit scene garden round silent birds water volume bell duration save close confirm focused rested retry language custom desc'.split(' ');
const extras = {
  en: ["Bamboo at Dawn", "Change garden", "Last 7 days", "Today", "Timers completed", "Scheduled minutes", "Each finished timer counts on the day it ends. This browser records the time you set, even if you stepped away. Breaks and skips are excluded.", "Visit the garden", "No sessions yet. Finish a focus timer to see it here."],
  zh: ["竹院晨曦", "切换庭院", "最近七天", "今天", "轮次", "分钟", "只统计自然结束的专注计时，休息和跳过不计入。记录保存在此浏览器。", "休息时进园", "还没有记录。完成一次专注后会显示在这里。"],
  ko: ["새벽 대숲", "정원 변경", "최근 7일", "오늘", "횟수", "분", "완료한 집중 타이머만 이 브라우저에 저장됩니다. 휴식과 건너뛴 시간은 제외됩니다.", "정원에서 쉬기", "집중을 마치면 여기에 기록됩니다."],
  ja: ["朝の竹庭", "庭を切り替える", "過去7日間", "今日", "回数", "分", "完了した集中タイマーのみをこのブラウザに保存します。休憩とスキップは含みません。", "庭で休む", "集中を完了するとここに表示されます。"],
  vi: ["Bình minh rừng tre", "Đổi khu vườn", "7 ngày qua", "Hôm nay", "Phiên", "Phút", "Chỉ lưu phiên tập trung đã hoàn tất trong trình duyệt này. Không tính giờ nghỉ và phiên bỏ qua.", "Nghỉ trong vườn", "Phiên hoàn tất đầu tiên sẽ hiện ở đây."],
  th: ["รุ่งอรุณในสวนไผ่", "เปลี่ยนสวน", "7 วันที่ผ่านมา", "วันนี้", "รอบ", "นาที", "บันทึกเฉพาะรอบสมาธิที่จับเวลาจนครบในเบราว์เซอร์นี้ ไม่นับช่วงพักหรือรอบที่ข้าม", "พักในสวน", "เมื่อจบรอบสมาธิแล้วจะแสดงที่นี่"],
};
const guide = `<section class="guide" aria-labelledby="how">
<h2 id="how">How to use the 25-minute Pomodoro timer</h2>
<p>Choose one task, such as reading a chapter or outlining a draft. Select <strong>Start focus</strong> for 25 minutes. When the timer finishes, start a 5-minute break. After four completed sessions, the timer offers a 15-minute long break.</p>
<h3>Can I use a 50/10 timer for studying?</h3>
<p>Open Settings, choose 50 / 10 and save. You get 50 minutes to study, a 10-minute short break and a 20-minute long break. For a shorter session, choose Custom and enter your own minutes.</p>
<button id="longPreset" class="pill">Choose 50 / 10</button>
<h3>Can I change tabs or close the page?</h3>
<p>The countdown uses a finish time saved in this browser. Return here to see the remaining time. Pause first if you want to stop the clock. A sleeping device may delay the chime.</p>
<h3>How do I use the study timer with nature sounds?</h3>
<p>Open Sounds and choose Birdsong or Stream. Adjust the volume, then select the garden name to switch between Moonlit Waters and Bamboo at Dawn. For silence, choose Silent and turn off End chime.</p>
<h3>Can I visit the garden during a break?</h3>
<p>Select Start break, then Visit the garden. Your break timer keeps running while you explore. Choose Bamboo walk or visit the Grove. Choose Back to Focus to return at any time.</p>
<h3>How does the focus tree grow?</h3>
<p>Open Last 7 days and choose Walk to the Grove to plant a tree. After planting, finish solo Pomodoro sessions in this browser. The first flowers appear at 25 minutes, more open at 75, and the tree reaches full bloom at 150. The tree keeps growing across weeks. Skipped timers, breaks and group sessions don’t count.</p>
<h3>What counts toward the last 7 days?</h3>
<p>Open the chart to see completed focus timers and their scheduled minutes, grouped by the day each timer ended. A 25-minute timer that ends just after midnight counts toward the new day. Skips and breaks are excluded. The record stays in this browser.</p>
<h3>Can I study with other people?</h3>
<p>Open an <a href="/study-room">online study room</a> to join a public timer or create a room and share the link with friends. Your personal timer runs separately, so pause it first if you need to.</p>
<a href="/guide?lang=en">Explore the Stillroom garden</a>
<p><a href="/pricing">Pricing</a> · <a href="/terms-of-use">Terms of Use</a> · <a href="/privacy">Privacy</a></p>
</section>`;
export function focusPage(html, lang) {
  const copy = Object.fromEntries(keys.map((key,i)=>[key,words[lang][i]]));
  'dawn switchScene history today sessions totalMinutes privacy visit empty'.split(' ').forEach((key,i)=>copy[key]=extras[lang][i]);
  copy.study = {en:'Study together',zh:'自习室（英文）',ko:'함께 공부하기 (영어)',ja:'一緒に勉強（英語）',vi:'Học cùng nhau (EN)',th:'ห้องเรียนร่วมกัน (EN)'}[lang];
  copy.grove = {en:'Walk to the Grove',zh:'去树语坪',ko:'나무 마당으로 걷기',ja:'樹語坪まで歩く',vi:'Đi tới rặng cây',th:'เดินไปป่าไม้เล็ก'}[lang];
  copy.growth = {
    en:['Sapling','First flowers','In bloom','Full bloom','# min until the next stage'],
    zh:['幼苗','初花','花开','盛放','距下一阶段还差 # 分钟'],
    ko:['묘목','첫 꽃','개화','만개','다음 단계까지 #분'],
    ja:['苗木','初花','開花','満開','次の段階まであと#分'],
    vi:['Cây non','Hoa đầu mùa','Nở hoa','Nở rộ','Còn # phút đến giai đoạn tiếp theo'],
    th:['ต้นกล้า','ดอกแรก','ผลิบาน','บานเต็มที่','อีก # นาทีถึงขั้นถัดไป']
  }[lang];
  copy.lang = lang;
  const body = html.replace('__F_guide__', lang === 'en' ? guide : '');
  return body.replace(/__F_(\w+?)__/g, (_,key)=>key==='copy' ? JSON.stringify(copy) : copy[key]);
}

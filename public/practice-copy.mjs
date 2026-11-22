export const words={
  zh:['方寸之间','木鱼','盘手串','敲木鱼','盘手串','按住提槌，向下敲击，也可以轻点。','用指腹轻轻盘过木珠，一颗一颗，慢慢来。','本次敲击','本次盘过','声音开启','已静音','去圆殿坐一会儿 →','返回场景','敲一下木鱼','轻轻盘过一颗木珠'],
  en:['Stillroom','Wooden fish','Beads','Tap the wooden fish','Turn the beads','Hold to lift the mallet, then stroke down or tap.','Draw the strand up or down, one bead at a time.','taps this session','beads this session','Sound on','Muted','Sit in the round hall →','Back to the garden','Strike the wooden fish','Turn one bead'],
  ko:['고요한 방','목탁','염주','목탁 두드리기','염주 굴리기','눌러 채를 들고 아래로 내리거나 가볍게 두드리세요.','엄지로 위아래로 밀어 한 알씩 굴려 보세요.','이번 두드림','이번에 굴린 알','소리 켜짐','음소거','원형 법당에 앉으러 가기 →','정원으로 돌아가기','목탁 한 번 두드리기','염주 한 알 굴리기']
};
export const bowlWords={
  zh:['颂钵','鸣钵','轻敲听余音，沿钵口缓缓画圈。','本次敲击与绕圈'],
  en:['Singing bowl','Sound the bowl','Tap to strike, or trace the rim slowly.','strikes and turns'],
  ko:['싱잉볼','싱잉볼 울리기','가볍게 두드리거나 테두리를 따라 천천히 원을 그리세요.','타격 및 회전 횟수']
};

export const backLabels={zh:'返回',en:'Back',ko:'뒤로'};
export const modes=['wood','beads','bowl'];
export function practiceMode(params){
  return Math.max(0,modes.indexOf(params.get('mode')));
}
export function instrumentCopy(lang,i){
  const w=words[lang],b=bowlWords[lang];
  return i===2
    ? {heading:b[1],action:b[1],hint:b[2],unit:b[3]}
    : {heading:w[3+i],action:w[13+i],hint:w[5+i],unit:w[7+i]};
}

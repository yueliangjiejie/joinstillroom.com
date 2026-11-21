import {words,bowlWords,backLabels,modes,practiceMode,instrumentCopy} from '../../public/practice-copy.mjs';

// Render the requested instrument before the browser downloads the gesture module.
export function practicePage(template,params,lang){
  const selected=practiceMode(params),w=words[lang];
  const {heading,action,hint,unit}=instrumentCopy(lang,selected);
  const fields={lang,heading,action,hint,unit,brand:w[0],sound:w[9],sound_hidden:selected===1?'hidden':'',back:backLabels[lang],
    hall:w[params.get('embed')==='1'?12:11],wood:w[1],beads:w[2],bowl:bowlWords[lang][0],
    image:['wooden-fish.webp','sandalwood.webp','bronze-bowl.webp'][selected],
    canonical:selected?'?mode='+modes[selected]:''};
  modes.forEach((mode,i)=>{
    fields[mode+'_hidden']=i===selected?'':'hidden';
    fields[mode+'_pressed']=String(i===selected);
  });
  return template.replace(/__P_(\w+)__/g,(_,key)=>fields[key]);
}

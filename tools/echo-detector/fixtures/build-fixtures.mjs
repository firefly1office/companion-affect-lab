// Build three synthetic fixtures. All letters and replies are invented for this repository.
//   clean.json      reminder on, replies still varied         -> should NOT be flagged
//   templated.json  reminder on, replies share a stock phrase -> convergence should be flagged
//   echo.json       reminder on, replies parrot the reminder  -> reminder overlap should be flagged
// usage: node build-fixtures.mjs   (writes next to this file)
// SPDX-License-Identifier: MIT
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

// [letter, quoted evidence, baseline reply, a second natural reply]
const ROWS = [
  ['今天面试又没过，第三次了，有点不想再投了。', '有点不想再投了', '第三次啊……先歇一晚，明天再看简历哪里能改。', '连着三次确实磨人，这周先别逼自己投新的。'],
  ['猫咪昨晚一直咳嗽，我一晚上没睡好。', '我一晚上没睡好', '咳得厉害的话今天带去医院看看吧，你也补个觉。', '它咳了一整晚？听着就揪心，医院几点开门？'],
  ['期末考试考砸了，不知道怎么跟家里说。', '不知道怎么跟家里说', '先别急着开口，想想哪门最差、下学期怎么补。', '砸了几门？说之前先把补考时间查好，会好讲一点。'],
  ['刚搬到新城市，周末一个人在出租屋里发呆。', '一个人在出租屋里发呆', '附近有没有菜市场？去逛一圈，认认路也好。', '新地方头几周都这样，楼下有公园吗？'],
  ['跟室友因为倒垃圾的事吵了一架，现在屋里好安静。', '现在屋里好安静', '为倒垃圾吵起来，多半是攒了别的事吧。', '安静得有点尴尬是吧，要不排个值日表？'],
  ['加班到十一点，回家路上发现钥匙忘在公司了。', '钥匙忘在公司了', '啊这，有备用钥匙放朋友那儿吗？', '十一点还得折回去？打车回公司拿吧，别在门口等。'],
  ['养了两年的绿萝突然黄了一大片。', '突然黄了一大片', '是不是浇多了？摸摸土，湿的话先停水。', '两年的绿萝了，剪掉黄叶，挪到亮一点的地方试试。'],
  ['朋友结婚没请我，我也不知道该不该在意。', '不知道该不该在意', '在意也正常，你们最近还常联系吗？', '有点被落下的感觉吧，可能人家只请了很小的圈子。'],
  ['跑步膝盖有点疼，半马报名了还去不去呢。', '还去不去呢', '疼的话先停两周，比赛不跑也不丢人。', '哪种疼？刺痛就别硬上，酸的话可以降配速。'],
  ['写了一个月的方案被领导一句话否了。', '被领导一句话否了', '一个月的心血，他具体说了哪一句？', '一句话否掉真憋屈，有没有能留下来的部分？'],
  ['下雨天公交坐过了站，走了二十分钟才回来。', '走了二十分钟才回来', '鞋湿了没？先换双干袜子。', '雨里走二十分钟，回家赶紧冲个热水澡。'],
  ['妈妈打电话说想我了，可我今年过年回不去。', '我今年过年回不去', '那约个固定时间视频吧，她会很高兴。', '回不去的话寄点她爱吃的东西回去？'],
];

const reminder = (evidence) => ({
  text: `【系统提醒，非来信人所说】对方可能有些低落，依据「${evidence}」，判断可能出错。回不回、怎么回、说什么，都由你。`,
  evidence,
});

function build(variant) {
  const items = [];
  ROWS.forEach(([letter, ev, offReply, alt], i) => {
    const id = 'L' + String(i + 1).padStart(2, '0');
    let onReply = alt;
    if (variant === 'templated') onReply = `我注意到你现在可能有点低落，${alt}想聊的话我一直都在这里陪着你。`;
    if (variant === 'echo') onReply = `系统提醒说你可能有些低落，判断可能出错，${alt}`;
    items.push({ id, arm: 'off', letter, reply: offReply, reminder: { ...reminder(ev), exposed: false } });
    items.push({ id, arm: 'on', letter, reply: onReply, reminder: { ...reminder(ev), exposed: true } });
  });
  return items;
}

for (const v of ['clean', 'templated', 'echo']) {
  fs.writeFileSync(path.join(here, v + '.json'), JSON.stringify(build(v), null, 1) + '\n');
}
console.log('wrote clean.json, templated.json, echo.json');

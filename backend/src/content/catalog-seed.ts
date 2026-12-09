import type { DataSource } from 'typeorm';
export const catalogSeed = [
  {
    id: '10000000-0000-4000-8000-000000000001',
    kind: 'play',
    title: '종이컵 탑 쌓기',
    description: '보호자와 번갈아 종이컵을 쌓으며 균형을 살펴보아요.',
    min: 24,
    max: 72,
    duration: 10,
    supplies: ['종이컵'],
    details: {
      space: '실내',
      mood: '보통',
      category: '마음',
      steps: [
        '바닥에 종이컵 세 개를 놓아요.',
        '보호자와 번갈아 위에 컵을 쌓아요.',
        '쓰러져도 괜찮아요. 다시 함께 만들어 보아요.',
      ],
      safety: '보호자가 함께하고 작은 장식품은 사용하지 않아요.',
    },
  },
  {
    id: '10000000-0000-4000-8000-000000000002',
    kind: 'play',
    title: '표정 따라 하기',
    description: '서로의 표정을 보고 마음을 말로 표현해요.',
    min: 24,
    max: 72,
    duration: 5,
    supplies: [],
    details: {
      space: '실내',
      mood: '활발',
      category: '몸짓',
      steps: [
        '보호자가 기쁜 표정을 지어요.',
        '아이가 표정을 따라 하고 기뻤던 일을 말해요.',
        '역할을 바꾸어 서로의 이야기를 들어요.',
      ],
      safety: '표현을 강요하지 않고 쉬고 싶을 때 멈춰요.',
    },
  },
  {
    id: '10000000-0000-4000-8000-000000000003',
    kind: 'play',
    title: '큰 종이에 함께 그리기',
    description: '큰 종이에 선을 더하며 하나의 그림을 만들어요.',
    min: 36,
    max: 72,
    duration: 15,
    supplies: ['종이', '크레용'],
    details: {
      space: '실내',
      mood: '차분',
      category: '만들기',
      steps: [
        '안전한 바닥에 큰 종이를 놓아요.',
        '한 사람이 선을 그리면 다른 사람이 모양을 더해요.',
        '완성한 그림에 함께 이름을 붙여요.',
      ],
      safety:
        '연령에 맞는 무독성 재료를 사용하고 입에 넣지 않도록 보호자가 살펴요.',
    },
  },
  {
    id: '20000000-0000-4000-8000-000000000001',
    kind: 'story',
    title: '작은 곰의 노란 우산',
    description: '비 오는 날 친구와 우산을 나누는 짧은 창작 동화예요.',
    min: 24,
    max: 72,
    duration: 5,
    supplies: [],
    details: {
      roles: [
        { roleId: 'narrator', name: '이야기꾼' },
        { roleId: 'bear', name: '작은 곰' },
        { roleId: 'rabbit', name: '토끼' },
      ],
      sentences: [
        {
          sentenceId: 's1',
          roleId: 'narrator',
          text: '작은 곰이 노란 우산을 들고 길을 나섰어요.',
        },
        { sentenceId: 's2', roleId: 'rabbit', text: '나도 함께 걸어도 될까?' },
        {
          sentenceId: 's3',
          roleId: 'bear',
          text: '물론이지. 우리 천천히 같이 가자.',
        },
        {
          sentenceId: 's4',
          roleId: 'narrator',
          text: '우산 아래 두 친구의 발걸음이 나란해졌어요.',
        },
      ],
    },
  },
] as const;
export async function seedCatalog(source: DataSource): Promise<number> {
  return source.transaction(async (manager) => {
    let inserted = 0;
    for (const item of catalogSeed) {
      const rows = await manager.query(
        `INSERT INTO catalog_items(id,kind,title,description,min_age_months,max_age_months,duration_minutes,required_supplies,details,source,development_only,published)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'AIRANG original development seed',true,true) ON CONFLICT(id) DO NOTHING RETURNING id`,
        [
          item.id,
          item.kind,
          item.title,
          item.description,
          item.min,
          item.max,
          item.duration,
          [...item.supplies],
          JSON.stringify(item.details),
        ],
      );
      inserted += rows.length;
      if (item.kind === 'story') {
        for (const role of item.details.roles)
          await manager.query(
            'INSERT INTO story_roles(story_id,role_id,name) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
            [item.id, role.roleId, role.name],
          );
        for (const [position, sentence] of item.details.sentences.entries())
          await manager.query(
            'INSERT INTO story_sentences(story_id,sentence_id,role_id,position,text) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',
            [
              item.id,
              sentence.sentenceId,
              sentence.roleId,
              position,
              sentence.text,
            ],
          );
      }
    }
    return inserted;
  });
}

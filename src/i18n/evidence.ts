import { registerStrings } from './index';

// Strings for the "studies" screen and the "Your data" section of Settings.
// Reference lines are plain English constants in src/screens/evidence.ts and are not translated.
registerStrings({
  en: {
    'set.studies': 'See the studies',
    'ev.title': 'The studies',
    'ev.lead':
      'Practising these tasks reliably makes you faster at these tasks. Whether that carries over to sport or everyday life is uncertain. This app trains reaction speed and attention. It does not treat or improve eyesight.',
    'ev.legend': 'How strong is the evidence?',
    'ev.legend.note': 'This is our own plain rating of how well each claim is supported.',
    'ev.str.strong': 'Strong',
    'ev.str.moderate': 'Moderate',
    'ev.str.limited': 'Limited',
    'ev.rel': 'Related to: {what}',
    'ev.rel.general': 'General',
    'ev.rel.all': 'All games',
    'ev.refs': 'References',
    'ev.overview': 'General review',
    'ev.note':
      'These summaries were checked against abstracts and bibliographic records, not full texts. This is general information, not medical advice.',

    'ev.t1.title': 'More choices, slower reaction',
    'ev.t1.body': 'Reaction time rises steadily as the number of possible targets grows. This is why higher levels add more target positions.',
    'ev.t2.title': 'Light-board reaction drills',
    'ev.t2.body':
      'A commonly used light-board device measures reaction time with moderate-to-good repeatability, and scores improve with practice on the task. Improvement in sport from this training is not established.',
    'ev.t3.title': 'Vision training in baseball',
    'ev.t3.body':
      'Two studies with college baseball teams reported better vision-test scores or batting statistics after vision training. Both were small and lacked proper control groups.',
    'ev.t4.title': 'Tracking several objects',
    'ev.t4.body': 'In one study, soccer players’ passing decisions improved after this kind of training. A later study did not find a clear effect.',
    'ev.t4.q': 'contested',
    'ev.t5.title': 'Wide field of view',
    'ev.t5.body':
      'In a large long-term trial with older adults, speed-of-processing training improved the trained ability, and the gain was still measurable ten years later. Evidence for younger adults and athletes is lacking.',
    'ev.t5.q': 'older adults',
    'ev.t6.title': 'Strobe (intermittent vision) training',
    'ev.t6.body': 'Small studies report gains in some visual and short-term-memory tasks. Methods vary a lot and samples are small.',
    'ev.t7.title': 'Stopping yourself',
    'ev.t7.body':
      'Athletes tend to show better stopping control than non-athletes. There is no good evidence that training it this way improves sport performance.',
    'ev.t8.title': 'Does it carry over?',
    'ev.t8.body':
      'A large review of “brain training” found clear gains on the trained tasks, weaker gains on similar tasks, and little evidence for everyday benefits. Action video games have been reported to improve visual attention, but that finding is debated.',
    'ev.t8.q': 'for this caution',
    'ev.t9.title': 'Eye warm-up and eye exercises',
    'ev.t9.body':
      'Eye exercises do not correct nearsightedness or other focusing errors. We found no direct evidence that an eye warm-up improves reaction speed, so the warm-up is only for comfort. Looking far away during breaks is commonly advised for screen-related eye strain; evidence for it is preliminary.',
    'ev.t9.q': 'that exercises do not fix eyesight',
    'ev.t10.title': 'Difficulty that adapts',
    'ev.t10.body':
      'The app keeps you succeeding roughly 80% of the time. A theoretical study suggests learning is fastest around 85% success. This comes from models, not from human reaction training.',
    'ev.t11.title': 'Timing on a phone',
    'ev.t11.body':
      'Phones and browsers add their own delay, so measured times run longer than true reaction time and differ between devices. Compare with your own past results on the same phone.',

    'set.data': 'Your data',
    'set.data.body': 'Your results are saved only in this browser on this phone. Use this to move them to another phone or browser.',
    'set.copy': 'Copy my data',
    'set.copied': 'Copied',
    'set.copyFail': 'Automatic copying was refused. Select the text below and copy it yourself.',
    'set.dataText': 'Your data',
    'set.restore': 'Restore from copied data',
    'set.restoreTitle': 'Restore your data',
    'set.restoreBody': 'Paste the data you copied here. This replaces everything saved on this phone.',
    'set.restoreConfirm': 'Restore',
    'set.restoreBad': 'That doesn’t look like data from this app',
  },
  ko: {
    'set.studies': '연구 살펴보기',
    'ev.title': '관련 연구',
    'ev.lead':
      '이런 과제를 연습하면 해당 과제는 분명히 빨라져요. 하지만 스포츠나 일상생활로 이어지는지는 확실하지 않아요. 이 앱은 반응 속도와 주의력을 훈련해요. 시력을 치료하거나 좋아지게 하지는 않아요.',
    'ev.legend': '근거는 얼마나 탄탄할까요?',
    'ev.legend.note': '각 주장이 얼마나 뒷받침되는지 저희가 쉬운 말로 매긴 평가예요.',
    'ev.str.strong': '강함',
    'ev.str.moderate': '보통',
    'ev.str.limited': '제한적',
    'ev.rel': '관련: {what}',
    'ev.rel.general': '전반',
    'ev.rel.all': '모든 게임',
    'ev.refs': '참고문헌',
    'ev.overview': '종합 리뷰',
    'ev.note':
      '이 요약은 전문이 아니라 초록과 서지 정보를 바탕으로 확인했어요. 일반적인 정보일 뿐 의학적 조언이 아니에요.',

    'ev.t1.title': '선택지가 많을수록 반응이 느려져요',
    'ev.t1.body': '나올 수 있는 목표의 수가 늘어날수록 반응 시간이 꾸준히 길어져요. 그래서 높은 레벨일수록 목표 위치를 더 늘려요.',
    'ev.t2.title': '라이트보드 반응 훈련',
    'ev.t2.body':
      '널리 쓰이는 라이트보드 장치는 반응 시간을 보통에서 좋은 수준의 반복 측정 일관성으로 재고, 과제를 연습하면 점수가 좋아져요. 이 훈련으로 스포츠 실력이 나아진다는 점은 확인되지 않았어요.',
    'ev.t3.title': '야구 시각 훈련',
    'ev.t3.body':
      '대학 야구팀을 대상으로 한 두 연구에서 시각 훈련 후 시력 검사 점수나 타격 기록이 좋아졌다고 보고했어요. 하지만 둘 다 규모가 작고 제대로 된 대조군이 없었어요.',
    'ev.t4.title': '여러 물체 추적',
    'ev.t4.body': '한 연구에서는 이런 훈련 뒤에 축구 선수들의 패스 판단이 좋아졌어요. 이후 연구에서는 뚜렷한 효과를 찾지 못했어요.',
    'ev.t4.q': '논쟁 중',
    'ev.t5.title': '넓은 시야',
    'ev.t5.body':
      '고령층을 대상으로 한 대규모 장기 연구에서 처리 속도 훈련은 훈련한 능력을 향상시켰고, 그 효과가 10년 뒤에도 측정됐어요. 더 젊은 성인이나 운동선수에 대한 근거는 부족해요.',
    'ev.t5.q': '고령층',
    'ev.t6.title': '스트로브(간헐적 시야) 훈련',
    'ev.t6.body': '소규모 연구에서 일부 시각 과제와 단기 기억 과제가 좋아졌다고 보고했어요. 다만 연구 방법이 제각각이고 표본이 작아요.',
    'ev.t7.title': '스스로 멈추기',
    'ev.t7.body':
      '운동선수는 비선수보다 멈추는 조절 능력이 더 좋은 경향이 있어요. 하지만 이런 방식으로 훈련하면 운동 수행이 좋아진다는 확실한 근거는 없어요.',
    'ev.t8.title': '다른 곳으로 이어질까요?',
    'ev.t8.body':
      '“두뇌 훈련”을 다룬 대규모 리뷰에서는 훈련한 과제에서는 뚜렷한 향상이, 비슷한 과제에서는 더 약한 향상이 나타났고, 일상생활에서의 이점을 뒷받침하는 근거는 거의 없었어요. 액션 비디오 게임이 시각 주의력을 높인다는 보고도 있지만, 이 결과는 논쟁 중이에요.',
    'ev.t8.q': '이 주의 사항에 대해',
    'ev.t9.title': '눈 풀기와 눈 운동',
    'ev.t9.body':
      '눈 운동으로 근시나 다른 초점 문제를 바로잡을 수는 없어요. 눈 풀기가 반응 속도를 높인다는 직접적인 근거는 찾지 못해서, 눈 풀기는 편안함을 위한 것이에요. 화면 때문에 눈이 피로할 때 쉬는 동안 먼 곳을 보라고 흔히 권하지만, 이에 대한 근거는 아직 예비 단계예요.',
    'ev.t9.q': '눈 운동으로 시력이 나아지지 않는다는 점에 대해',
    'ev.t10.title': '맞춰서 바뀌는 난이도',
    'ev.t10.body':
      '이 앱은 성공률이 대략 80%에 머물도록 맞춰요. 한 이론 연구에서는 성공률이 85% 안팎일 때 학습이 가장 빠르다고 제안해요. 이는 모델에서 나온 결과이고, 사람의 반응 훈련에서 나온 결과는 아니에요.',
    'ev.t11.title': '휴대폰에서의 시간 측정',
    'ev.t11.body':
      '휴대폰과 브라우저에는 자체 지연이 있어서 측정된 시간은 실제 반응 시간보다 길게 나오고 기기마다 달라요. 같은 휴대폰에서 나의 이전 결과와 비교해 보세요.',

    'set.data': '내 데이터',
    'set.data.body': '결과는 이 휴대폰의 이 브라우저에만 저장돼요. 다른 휴대폰이나 브라우저로 옮길 때 사용하세요.',
    'set.copy': '내 데이터 복사',
    'set.copied': '복사했어요',
    'set.copyFail': '자동 복사가 거부됐어요. 아래 텍스트를 직접 선택해서 복사해 주세요.',
    'set.dataText': '내 데이터',
    'set.restore': '복사한 데이터로 복원',
    'set.restoreTitle': '데이터 복원',
    'set.restoreBody': '복사한 데이터를 여기에 붙여넣어 주세요. 이 휴대폰에 저장된 내용이 모두 바뀌어요.',
    'set.restoreConfirm': '복원',
    'set.restoreBad': '이 앱의 데이터가 아닌 것 같아요',
  },
  ru: {
    'set.studies': 'Посмотреть исследования',
    'ev.title': 'Исследования',
    'ev.lead':
      'Регулярная практика этих заданий надёжно делает вас быстрее именно в них. Переносится ли это на спорт или повседневную жизнь, неясно. Приложение тренирует скорость реакции и внимание. Оно не лечит зрение и не улучшает его.',
    'ev.legend': 'Насколько надёжны данные?',
    'ev.legend.note': 'Это наша простая оценка того, насколько хорошо подтверждено каждое утверждение.',
    'ev.str.strong': 'Надёжные',
    'ev.str.moderate': 'Умеренные',
    'ev.str.limited': 'Ограниченные',
    'ev.rel': 'Относится к: {what}',
    'ev.rel.general': 'В целом',
    'ev.rel.all': 'Все игры',
    'ev.refs': 'Источники',
    'ev.overview': 'Общий обзор',
    'ev.note':
      'Эти краткие изложения сверены с аннотациями и библиографическими записями, а не с полными текстами. Это общая информация, а не медицинский совет.',

    'ev.t1.title': 'Больше выбора, медленнее реакция',
    'ev.t1.body': 'Время реакции стабильно растёт по мере того, как увеличивается число возможных целей. Поэтому на высоких уровнях добавляются новые позиции целей.',
    'ev.t2.title': 'Тренировка реакции на световой панели',
    'ev.t2.body':
      'Широко используемое устройство со световой панелью измеряет время реакции с умеренной или хорошей повторяемостью, а результаты улучшаются с практикой в этом задании. Улучшение в спорте от такой тренировки не доказано.',
    'ev.t3.title': 'Зрительные тренировки в бейсболе',
    'ev.t3.body':
      'В двух исследованиях с университетскими бейсбольными командами после зрительных тренировок сообщалось о лучших результатах тестов зрения или бейсбольной статистике. Оба исследования были небольшими и без полноценных контрольных групп.',
    'ev.t4.title': 'Слежение за несколькими объектами',
    'ev.t4.body': 'В одном исследовании решения футболистов при выполнении передач улучшились после такой тренировки. Более позднее исследование чёткого эффекта не обнаружило.',
    'ev.t4.q': 'спорно',
    'ev.t5.title': 'Широкое поле зрения',
    'ev.t5.body':
      'В крупном многолетнем исследовании с пожилыми людьми тренировка скорости обработки улучшила тренируемый навык, и прирост всё ещё удавалось измерить через десять лет. Данных для более молодых взрослых и спортсменов не хватает.',
    'ev.t5.q': 'пожилые люди',
    'ev.t6.title': 'Стробоскопические тренировки (прерывистое зрение)',
    'ev.t6.body': 'Небольшие исследования сообщают об улучшении в некоторых зрительных заданиях и заданиях на кратковременную память. Методики сильно различаются, а выборки малы.',
    'ev.t7.title': 'Умение себя остановить',
    'ev.t7.body':
      'У спортсменов контроль остановки в среднем лучше, чем у неспортсменов. Надёжных данных о том, что такая тренировка улучшает спортивные результаты, нет.',
    'ev.t8.title': 'Переносится ли это?',
    'ev.t8.body':
      'Крупный обзор «тренировки мозга» показал явный прирост в тренируемых заданиях, более слабый в похожих и мало данных о пользе в повседневной жизни. Сообщалось, что экшн-игры улучшают зрительное внимание, но этот вывод оспаривается.',
    'ev.t8.q': 'для этой оговорки',
    'ev.t9.title': 'Разминка и упражнения для глаз',
    'ev.t9.body':
      'Упражнения для глаз не исправляют близорукость и другие нарушения фокусировки. Прямых данных о том, что разминка для глаз ускоряет реакцию, мы не нашли, поэтому разминка нужна только для комфорта. При зрительном утомлении от экранов в перерывах обычно советуют смотреть вдаль; данные об этом пока предварительные.',
    'ev.t9.q': 'о том, что упражнения не исправляют зрение',
    'ev.t10.title': 'Сложность, которая подстраивается',
    'ev.t10.body':
      'Приложение подбирает сложность так, чтобы у вас получалось примерно в 80% случаев. Теоретическое исследование предполагает, что быстрее всего учатся при успехе около 85%. Этот вывод получен на моделях, а не на тренировках реакции у людей.',
    'ev.t11.title': 'Измерение времени на телефоне',
    'ev.t11.body':
      'У телефонов и браузеров есть собственная задержка, поэтому измеренное время длиннее настоящей реакции и различается между устройствами. Сравнивайте с вашими прошлыми результатами на этом же телефоне.',

    'set.data': 'Ваши данные',
    'set.data.body': 'Результаты хранятся только в этом браузере на этом телефоне. Так их можно перенести на другой телефон или в другой браузер.',
    'set.copy': 'Скопировать мои данные',
    'set.copied': 'Скопировано',
    'set.copyFail': 'Автоматическое копирование не удалось. Выделите текст ниже и скопируйте его вручную.',
    'set.dataText': 'Ваши данные',
    'set.restore': 'Восстановить из скопированных данных',
    'set.restoreTitle': 'Восстановление данных',
    'set.restoreBody': 'Вставьте сюда скопированные данные. Всё, что сохранено на этом телефоне, будет заменено.',
    'set.restoreConfirm': 'Восстановить',
    'set.restoreBad': 'Это не похоже на данные этого приложения',
  },
});

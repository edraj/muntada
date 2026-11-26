// dev:seed's cooking content: a Recipe post type, Kitchen and Baking categories, three home
// cooks, and long threads in English and Arabic that exercise every forum feature (custom
// fields, rich Markdown, pictures, quotes, a multiple-choice poll, an accepted answer, a pinned
// guide, a locked announcement, a thread long enough to page). Local dev tooling only.
// Opening posts live in ./posts/<key>.md; pictures in ./img (made by ./make-images.py).
import { readFileSync } from 'node:fs';
import type { Category, PostType } from '../../src/lib/model/types';
import type { SeedReaction, SeedThread, SeedUser } from './types';

const post = (name: string): string =>
	readFileSync(new URL(`./posts/${name}.md`, import.meta.url), 'utf8').trim();

export const COOKING_USERS: SeedUser[] = [
	{
		name: 'salma',
		role: 'member',
		displayname: 'سلمى',
		bio: 'طبّاخة منزلية، أحب أكلات بلاد الشام وأدوّن وصفات جدتي قبل أن تضيع.',
		locale: 'ar',
		avatar: 'avatar_salma'
	},
	{
		name: 'theo',
		role: 'member',
		displayname: 'Theo',
		bio: 'Home baker. Four years, about 300 loaves, one very loyal starter called Gerald.',
		locale: 'en',
		avatar: 'avatar_theo'
	},
	{
		name: 'rania',
		role: 'member',
		displayname: 'Rania',
		bio: 'Cooks in two languages. Weeknight dinners, big salads, anything with sumac.',
		locale: null
	}
];

const opt = (value: string, en: string, ar: string) => ({ value, label: { en, ar } });

/** Every custom field type: select, number, boolean, url, date, text and textarea. */
export const RECIPE_POST_TYPE: PostType = {
	key: 'recipe',
	label: { en: 'Recipe', ar: 'وصفة' },
	icon: 'book-open',
	qa: false,
	fields: [
		{
			key: 'cuisine',
			label: { en: 'Cuisine', ar: 'المطبخ' },
			type: 'select',
			required: true,
			options: [
				opt('levantine', 'Levantine', 'شامي'),
				opt('maghrebi', 'Maghrebi', 'مغاربي'),
				opt('italian', 'Italian', 'إيطالي'),
				opt('other', 'Other', 'آخر')
			]
		},
		{
			key: 'prep_minutes',
			label: { en: 'Prep time (minutes)', ar: 'مدة التحضير (بالدقائق)' },
			type: 'number',
			required: true
		},
		{
			key: 'servings',
			label: { en: 'Servings', ar: 'عدد الحصص' },
			type: 'number',
			required: false
		},
		{
			key: 'difficulty',
			label: { en: 'Difficulty', ar: 'الصعوبة' },
			type: 'select',
			required: false,
			options: [
				opt('easy', 'Easy', 'سهلة'),
				opt('medium', 'Medium', 'متوسطة'),
				opt('hard', 'Hard', 'صعبة')
			]
		},
		{
			key: 'vegetarian',
			label: { en: 'Vegetarian', ar: 'نباتية' },
			type: 'boolean',
			required: false
		},
		{ key: 'source', label: { en: 'Source', ar: 'المصدر' }, type: 'url', required: false },
		{
			key: 'first_cooked',
			label: { en: 'First cooked', ar: 'أول مرة طبختها' },
			type: 'date',
			required: false
		},
		{
			key: 'serve_with',
			label: { en: 'Serve with', ar: 'تُقدَّم مع' },
			type: 'text',
			required: false
		},
		{
			key: 'notes',
			label: { en: "Cook's notes", ar: 'ملاحظات الطاهي' },
			type: 'textarea',
			required: false
		}
	]
};

export const KITCHEN_CATEGORIES: Category[] = [
	{
		key: 'kitchen',
		name: { en: 'Kitchen', ar: 'المطبخ' },
		description: {
			en: 'Recipes, techniques and everyday cooking.',
			ar: 'وصفات وتقنيات وطبخ كل يوم.'
		},
		icon: 'coffee',
		color: '#c0532f',
		order: 40,
		parent: null,
		post_types: ['recipe', 'discussion', 'question'],
		tier: 'pub'
	},
	{
		key: 'baking',
		name: { en: 'Baking', ar: 'الخَبز' },
		description: {
			en: 'Bread, cakes and pastry: starters, schedules and crumb shots.',
			ar: 'الخبز والكعك والمعجنات: الخميرة والمواعيد وصور اللبّ.'
		},
		icon: 'sparkles',
		color: '#b7793b',
		order: 41,
		parent: 'kitchen',
		post_types: ['recipe', 'discussion', 'question'],
		tier: 'pub'
	}
];

export const COOKING_THREADS: SeedThread[] = [
	{
		key: 'cook_guide',
		tier: 'pub',
		category: 'kitchen',
		type: 'discussion',
		by: 'mod1',
		title: 'How to post a recipe · كيف تنشر وصفة',
		body: post('cook_guide'),
		tags: ['guide', 'markdown'],
		pinned: true,
		replies: [
			[
				'theo',
				'The table alignment trick is going straight into my sourdough post. I had been lining up baking schedules with spaces like an animal.'
			],
			[
				'salma',
				'شكرًا على هذا الدليل الرائع! لم أكن أعرف أن بإمكاني إخفاء النصوص الطويلة داخل `<details>`. سأستعملها لقسم «أخطاء شائعة» في وصفاتي.'
			],
			{
				by: 'alice',
				body: 'Small thing that tripped me up: I pasted a photo link from a recipe site and it showed as a plain link. So that is why. Uploading it instead worked straight away.'
			},
			{
				by: 'mod1',
				quote: 3,
				body: "Exactly: pictures from other sites are never loaded, for everyone's privacy. Upload or paste the file itself and it shows up for everyone."
			},
			[
				'rania',
				'Bookmarking for the `<p dir="rtl">` trick alone. My recipes are half Arabic, half English and the paragraphs kept lining up on the wrong side.'
			]
		]
	},
	{
		key: 'cook_shakshuka',
		tier: 'pub',
		category: 'kitchen',
		type: 'recipe',
		by: 'rania',
		title: 'Weeknight shakshuka for two (25 minutes, one pan)',
		body: post('cook_shakshuka'),
		tags: ['eggs', 'one-pan', 'weeknight'],
		fields: {
			cuisine: 'maghrebi',
			prep_minutes: 25,
			servings: 2,
			difficulty: 'easy',
			vegetarian: true,
			source: 'https://en.wikipedia.org/wiki/Shakshouka',
			first_cooked: '2019-03-02',
			serve_with: 'Crusty bread or warm pita, and a pot of mint tea',
			notes:
				'Any sweet pepper works.\nFor a smoky version, use smoked paprika.\nThe sauce freezes well; add the eggs when you reheat it.'
		},
		replies: [
			[
				'alice',
				'Made this tonight. Making the wells with the back of a spoon was a game changer: the eggs stayed exactly where I put them.'
			],
			[
				'salma',
				'شكشوكة جميلة جدًا! في بيتنا نضيف ملعقة صغيرة من الهريسة مع البهارات، ورشة كمون فوق البيض في النهاية. جرّبيها هكذا يا @rania وأخبريني.'
			],
			{
				by: 'rania',
				quote: 2,
				body: 'Harissa it is. I will stir a teaspoon in with the paprika next time. شكرًا سلمى! 🌶️'
			},
			[
				'theo',
				'Question: do you cover the pan while the eggs cook? Mine always end up with runny whites on top and hard yolks underneath.'
			],
			{
				by: 'rania',
				quote: 4,
				body: '@theo yes, lid on for the whole time the eggs cook, on low heat. The steam sets the tops of the whites while the yolks stay soft. If the whites still look glassy, spoon a little of the hot sauce over them and cover again for a minute.'
			},
			['mod1', 'The step pictures make this so easy to follow. More recipes like this, please!']
		]
	},
	{
		key: 'cook_maqluba',
		tier: 'pub',
		category: 'kitchen',
		type: 'recipe',
		by: 'salma',
		title: 'مقلوبة الدجاج والباذنجان على طريقة جدتي',
		body: post('cook_maqluba'),
		tags: ['أرز', 'باذنجان', 'دجاج'],
		fields: {
			cuisine: 'levantine',
			prep_minutes: 120,
			servings: 6,
			difficulty: 'hard',
			vegetarian: false,
			source: 'https://en.wikipedia.org/wiki/Maqluba',
			first_cooked: '2015-04-17',
			serve_with: 'لبن رائب وسلطة عربية',
			notes:
				'اتركوها ترتاح 10 دقائق قبل القلب.\nالقدر غير اللاصق يسهّل القلب كثيرًا.\nيمكن استبدال الدجاج بلحم الضأن.'
		},
		replies: [
			[
				'rania',
				'Salma, this is beautiful 😍 I have always been scared of the flip. Do you turn it straight onto the serving tray, or onto a plate first?'
			],
			{
				by: 'salma',
				quote: 1,
				body: 'مباشرة على الصينية! أضع الصينية مقلوبة فوق القدر، وأمسكهما معًا بإحكام بمنشفتين، ثم أقلب بحركة واحدة سريعة وواثقة. التردد هو العدو الحقيقي هنا 😄\n\nStraight onto the tray, in one quick, confident move. Hesitating is what breaks it.'
			},
			[
				'alice',
				'Could I make this vegetarian? Maybe chickpeas instead of the chicken, and vegetable stock?'
			],
			{
				by: 'salma',
				quote: 3,
				body: '@alice طبعًا! المقلوبة النباتية لذيذة جدًا: ضاعفي كمية الباذنجان والقرنبيط، وأضيفي كوبًا من الحمص المسلوق بين الطبقات، واستعملي مرق الخضار مع ملعقة صغيرة إضافية من البهارات.\n\nYes: double the eggplant and cauliflower, add a cup of cooked chickpeas between the layers, and use vegetable stock with an extra teaspoon of spices.'
			},
			['bob', 'مبروك على الصور! The layer diagram finally made the method click for me.'],
			[
				'theo',
				'The tip about weighing the rice down with a small upside-down plate is brilliant. Stealing it for pilaf.'
			]
		]
	},
	{
		key: 'cook_sourdough',
		tier: 'pub',
		category: 'baking',
		type: 'recipe',
		by: 'theo',
		title: 'My 3-day sourdough schedule (with a printable timeline)',
		body: post('cook_sourdough'),
		tags: ['sourdough', 'bread', 'schedule'],
		fields: {
			cuisine: 'other',
			prep_minutes: 45,
			servings: 10,
			difficulty: 'hard',
			vegetarian: true,
			source: 'https://en.wikipedia.org/wiki/Sourdough',
			first_cooked: '2020-04-11',
			serve_with: 'Good butter and flaky salt',
			notes:
				'Hands-on time is about 45 minutes spread over three days.\nWritten for a 24 °C kitchen: see the table for colder or warmer ones.'
		},
		replies: [
			[
				'alice',
				'This is the most useful bread post I have ever read. The "read the dough, not the timer" line is going on a sticky note.'
			],
			[
				'salma',
				'سؤال من مبتدئة: عندنا لا أجد دقيق الخبز بسهولة، هل يصلح الدقيق متعدد الاستعمالات؟ وهل أغيّر كمية الماء؟'
			],
			{
				by: 'theo',
				quote: 2,
				body: '@salma yes, all-purpose flour works. It absorbs less water, so start at **70 %** hydration (350 g of water instead of 375 g) and handle the dough gently during the folds. The loaf will be a little less tall, but still lovely.\n\nدقيق متعدد الاستعمالات يصلح، لكن قلّلي الماء إلى 350 غرامًا.'
			},
			[
				'rania',
				'Followed this to the letter at 22 °C and the bulk took 5 hours, exactly as your table says. First loaf with an actual ear! 🥖'
			],
			[
				'bob',
				'My loaf came out flat as a frisbee. Reading the troubleshooting now… I think I let the bulk go far too long while I was out.'
			],
			{
				by: 'theo',
				quote: 5,
				body: '@bob that is the most common one: over-fermented dough loses its strength. Next time, check it from the 3-hour mark, and if you have to go out, put it in the fridge for a while. The cold buys you a couple of hours.'
			}
		]
	},
	{
		key: 'cook_caramel',
		tier: 'pub',
		category: 'kitchen',
		type: 'question',
		by: 'alice',
		title: 'Why does my caramel keep crystallizing?',
		body: post('cook_caramel'),
		tags: ['sugar', 'caramel'],
		accept: 2,
		replies: [
			[
				'bob',
				'Stop stirring! That is almost always it. Swirl the pan instead once the sugar has dissolved.'
			],
			{ by: 'theo', body: post('cook_caramel_answer') },
			[
				'salma',
				'نحن في البيت نضيف بضع قطرات من عصير الليمون إلى السكر والماء، ولا نحرّك أبدًا بعد أن يذوب السكر، نكتفي بتدوير القدر. هكذا نعمل القَطر للكنافة منذ سنين ولم يتبلور معنا مرة واحدة.'
			],
			[
				'rania',
				'Once you are comfortable, try a dry caramel: sugar alone in the pan, no water. There is no syrup stage to crystallise in, but it browns fast and unevenly, so keep it moving by swirling and take it off a shade early.'
			],
			{
				by: 'alice',
				quote: 1,
				body: 'Guilty: I was stirring the whole time 🙈 Tried again tonight following @theo: a teaspoon of lemon juice, lid on for the first two minutes of boiling, and no spoon at all. Perfectly clear amber! Accepting that answer.'
			}
		]
	},
	{
		key: 'cook_oils',
		tier: 'pub',
		category: 'kitchen',
		type: 'discussion',
		by: 'bob',
		title: 'Which oils do you deep-fry with? (pick all that apply)',
		body: post('cook_oils'),
		tags: ['frying', 'poll'],
		poll: {
			question: 'What do you deep-fry with regularly?',
			options: [
				{ key: 'sunflower', label: 'Sunflower' },
				{ key: 'canola', label: 'Canola / rapeseed' },
				{ key: 'peanut', label: 'Peanut' },
				{ key: 'corn', label: 'Corn' },
				{ key: 'olive', label: 'Olive' },
				{ key: 'ghee', label: 'Ghee' }
			],
			multiple: true,
			closes_at: null
		},
		votes: [
			['alice', ['sunflower', 'olive']],
			['salma', ['sunflower', 'corn']],
			['theo', ['peanut']],
			['rania', ['canola', 'sunflower', 'olive']],
			['mod1', ['peanut', 'ghee']],
			['admin1', ['olive']],
			['bob', ['canola']]
		],
		replies: [
			[
				'theo',
				'Peanut, team partner. It handles reuse better than anything else I have tried, and fried chicken in it is unbeatable.'
			],
			[
				'salma',
				'في بيتنا زيت دوّار الشمس أو زيت الذرة للفلافل والقرنبيط، وزيت الزيتون للبيض المقلي فقط. جدتي كانت تقلي كل شيء بزيت الزيتون، لكنه غالٍ اليوم!'
			],
			[
				'alice',
				'Olive oil for shallow frying, sunflower for anything that needs a full pot. My reuse horror story: fish, then doughnuts, in the same oil. Never again.'
			],
			[
				'mod1',
				'Ghee for anything Indian, peanut for the rest. And strain the oil through a coffee filter after it cools: it lasts twice as long.'
			],
			{
				by: 'bob',
				quote: 4,
				body: 'The coffee filter tip is great, thank you. So far it is sunflower in the lead, which does not settle our argument at all. 😄'
			}
		]
	},
	{
		key: 'cook_dinners',
		tier: 'pub',
		category: 'kitchen',
		type: 'discussion',
		by: 'rania',
		title: 'What did you cook tonight? The weeknight dinner diary',
		body: post('cook_dinners'),
		tags: ['weeknight', 'ideas'],
		replies: [
			[
				'theo',
				'Tuesday is pasta night here. Tonight: spaghetti with a 20-minute tomato sauce. A tin of whole tomatoes, a big knob of butter and half an onion, simmered, onion fished out at the end. Embarrassingly simple, absurdly good.'
			],
			[
				'salma',
				'عندنا الليلة شوربة عدس مع خبز محمّص وليمون. أبسط عشاء في الدنيا وأدفأ واحد ❤️\n\n![شوربة عدس مع زيت الزيتون والكمون وخبز محمص]({{img:lentil_soup}})'
			],
			['alice', '@salma that soup looks so cosy. Is it red lentils only, or do you add rice too?'],
			{
				by: 'salma',
				quote: 3,
				body: 'عدس أحمر فقط، مع بصلة وجزرة وكمون. والسرّ في عصرة الليمون عند التقديم 🍋\n\nRed lentils only, with an onion, a carrot and cumin. The secret is the squeeze of lemon at the table.'
			},
			[
				'bob',
				'Leftover rice became egg fried rice. Day-old rice really is better for it; fresh rice turns to mush.'
			],
			[
				'rania',
				'Fattoush, because it was 30 °C and I refused to turn the oven on. The trick is frying the pita yourself.\n\n![A big bowl of fattoush with fried pita, tomato, cucumber, radish and pomegranate]({{img:fattoush}})'
			],
			[
				'mod1',
				'Friendly reminder: you can add photos straight from the editor (button, paste or drag and drop). They are stored on the forum, so they show up for everyone.'
			],
			{ by: 'theo', quote: 6, body: 'Fried or baked pita? I have only ever baked it.' },
			[
				'rania',
				'@theo fried, in a shallow pan, in batches. Baked is fine, but fried pita soaks up the dressing without going soggy for a good ten minutes.'
			],
			['admin1', 'Grilled halloumi, watermelon and mint. Not cooking, technically. Still counts.'],
			[
				'alice',
				'Mushroom risotto. I stirred for 25 minutes and listened to a whole podcast episode. Very therapeutic.'
			],
			[
				'salma',
				'الليلة فلافل بيتي! نقعت الحمص من الليلة الماضية، ولا تستعملوا الحمص المعلّب أبدًا للفلافل لأنه سيتفكك في الزيت.\n\n![طبق فلافل مع طحينة ومخلل لفت وطماطم وخبز]({{img:falafel_plate}})'
			],
			{
				by: 'bob',
				quote: 12,
				body: 'Wait, why not tinned chickpeas? I always assumed dried was just the traditional way.'
			},
			[
				'salma',
				'@bob tinned chickpeas are already cooked, so they are too soft and wet: the mixture will not hold and the falafel falls apart in the oil. Dried chickpeas, soaked overnight and ground raw, that is the whole secret.\n\nالحمص المعلّب مطبوخ أصلًا، والفلافل تحتاج إلى حمص نيء منقوع.'
			],
			[
				'theo',
				'Bread-adjacent confession: I had toast. Very good toast, though. Sourdough, salted butter, a little honey.'
			],
			['rania', 'Honestly, the best dinners are the toast dinners.'],
			[
				'alice',
				'Sheet-pan chicken thighs with potatoes, lemon and a whole head of garlic. 45 minutes, one tray to wash.'
			],
			[
				'mod1',
				"Made @rania's weeknight shakshuka from the recipe thread, with coriander instead of parsley and plenty of feta. Excellent."
			],
			[
				'bob',
				'Instant noodles, upgraded: a soft-boiled egg, spring onions, chilli crisp and a slice of cheese. Do not knock it until you have tried it.'
			],
			{
				by: 'salma',
				quote: 19,
				body: 'جبنة على النودلز؟ 😂 سأجربها من باب الفضول العلمي فقط.\n\nCheese on noodles? I will try it, purely for science.'
			},
			[
				'bob',
				'Science approves. The cheese melts into the broth and makes it creamy, like a cheat ramen.'
			],
			['theo', 'Lentil soup again, thanks to @salma. The lemon at the end really does make it.'],
			[
				'admin1',
				'Fish tacos: cod in a quick beer batter, cabbage slaw, lime crema. Fried at 180 °C, see the oils poll for my excuses.'
			],
			[
				'rania',
				'Mujaddara: lentils, rice and a mountain of crispy onions. Peak comfort food. The onions take longer than you think, so budget 40 minutes.'
			],
			[
				'salma',
				'المجدّرة! أكلة الفقراء والأغنياء معًا 😄 أنا أضيف إليها الكمون وأقدّمها مع اللبن والسلطة.'
			],
			['alice', 'Pancakes for dinner, because it is Friday and nobody can stop me.'],
			[
				'mod1',
				'Broccoli and chickpea curry with coconut milk. It freezes well, so I made a double batch.'
			],
			{
				by: 'theo',
				quote: 24,
				body: 'Any tips for the onions? Mine either burn or stay pale and floppy.'
			},
			[
				'rania',
				'@theo slice them thin and evenly, salt them a little, and start them in plenty of oil over medium heat. Stir more often as they colour, and pull them out when they are a shade lighter than you want: they keep darkening on the paper.'
			],
			[
				'salma',
				'شكرًا للجميع على هذا الموضوع الجميل، صار عندي قائمة عشاء للشهر كله 📝\n\nThank you all, I now have a dinner list for the whole month.'
			]
		]
	},
	{
		key: 'cook_kitchen_open',
		tier: 'pubstaff',
		category: 'announcements',
		type: 'announcement',
		by: 'mod1',
		title: 'The Kitchen is open: house rules for recipe threads',
		body: post('cook_kitchen_open'),
		locked: true,
		replies: [
			[
				'admin1',
				'Welcome to our new cooks @salma, @theo and @rania! The guide is pinned at the top of Kitchen.'
			]
		]
	}
];

/** Reactions spread over the cooking threads by most members (the forum's four kinds). */
export const COOKING_REACTIONS: SeedReaction[] = [
	['alice', 'cook_guide', null, 'insightful'],
	['theo', 'cook_guide', null, 'like'],
	['salma', 'cook_guide', null, 'love'],
	['rania', 'cook_guide', 4, 'like'],
	['alice', 'cook_shakshuka', null, 'love'],
	['bob', 'cook_shakshuka', null, 'like'],
	['salma', 'cook_shakshuka', null, 'love'],
	['mod1', 'cook_shakshuka', 5, 'insightful'],
	['theo', 'cook_shakshuka', 5, 'like'],
	['rania', 'cook_maqluba', null, 'love'],
	['alice', 'cook_maqluba', null, 'love'],
	['theo', 'cook_maqluba', null, 'like'],
	['admin1', 'cook_maqluba', null, 'love'],
	['rania', 'cook_maqluba', 2, 'laugh'],
	['alice', 'cook_maqluba', 4, 'insightful'],
	['alice', 'cook_sourdough', null, 'insightful'],
	['rania', 'cook_sourdough', null, 'love'],
	['bob', 'cook_sourdough', null, 'like'],
	['salma', 'cook_sourdough', 3, 'like'],
	['bob', 'cook_sourdough', 6, 'insightful'],
	['theo', 'cook_caramel', null, 'like'],
	['alice', 'cook_caramel', 2, 'insightful'],
	['rania', 'cook_caramel', 2, 'like'],
	['bob', 'cook_caramel', 2, 'love'],
	['theo', 'cook_caramel', 5, 'laugh'],
	['alice', 'cook_oils', 4, 'insightful'],
	['salma', 'cook_oils', null, 'like'],
	['theo', 'cook_dinners', 2, 'love'],
	['alice', 'cook_dinners', 6, 'love'],
	['bob', 'cook_dinners', 12, 'like'],
	['salma', 'cook_dinners', 16, 'laugh'],
	['theo', 'cook_dinners', 20, 'laugh'],
	['rania', 'cook_dinners', 25, 'love'],
	['alice', 'cook_dinners', 29, 'insightful'],
	['salma', 'cook_kitchen_open', null, 'love'],
	['theo', 'cook_kitchen_open', null, 'like']
];

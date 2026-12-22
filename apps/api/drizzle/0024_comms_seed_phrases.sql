-- Buzz phrase catalogue seed (FR-NUDGE-01). Wording can later change in the table without an app release.
INSERT INTO "comms"."nudge_phrases" ("id", "text_bn", "text_en", "sort") VALUES
	('come_eat', 'খেতে আসুন', 'Come and eat', 1),
	('call_me', 'ফোন করুন', 'Please call', 2),
	('come_home', 'বাড়ি আসুন', 'Come home', 3),
	('log_expense', 'খরচ লিখুন', 'Log your spending', 4),
	('take_medicine', 'ওষুধ খান', 'Take your medicine', 5),
	('just_calling', 'শুধু ডাকছি', 'Just thinking of you', 6),
	('budget_over', 'বাজেট শেষ', 'Budget is over', 7)
	ON CONFLICT DO NOTHING;

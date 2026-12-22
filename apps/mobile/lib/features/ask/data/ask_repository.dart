import '../../../data/api/ai_api.dart';

/// What the AI said (FR-AI-10): the sentence, the same thing written for speaking, and the
/// numbers that are shown bold inside the sentence.
class AskAnswer {
  const AskAnswer({
    required this.answer,
    required this.speechText,
    this.figures = const [],
  });

  final String answer;
  final String speechText;
  final List<String> figures;

  factory AskAnswer.fromJson(Map<String, dynamic> j) => AskAnswer(
        answer: '${j['answer'] ?? ''}',
        speechText: '${j['speechText'] ?? j['answer'] ?? ''}',
        figures: [
          for (final f in (j['figures'] as List? ?? const []))
            if (f is Map)
              '${f['text'] ?? f['label'] ?? f['value'] ?? ''}'
            else
              '$f',
        ].where((f) => f.isNotEmpty).toList(),
      );
}

/// Ask the family's own figures a question (B5). Throws `ApiException` with code `plan_required`
/// on the free plan and `ai_quota` when the month's questions are used up.
abstract class AskRepository {
  /// `POST /v1/families/:id/ai/ask {question}`.
  Future<AskAnswer> ask(String question);
}

class ApiAskRepository implements AskRepository {
  ApiAskRepository(this._api, this.familyId);

  final AiApi _api;
  final String? Function() familyId;

  @override
  Future<AskAnswer> ask(String question) async {
    final family = familyId();
    if (family == null) {
      throw StateError('no active family');
    }
    return AskAnswer.fromJson(await _api.ask(family, question));
  }
}

/// In-memory answers for tests: the board's sample, or the scripted [error].
class FakeAskRepository implements AskRepository {
  FakeAskRepository({this.error, AskAnswer? answer})
      : answer = answer ?? sample;

  static const sample = AskAnswer(
    answer:
        'এ মাসে বাজারে খরচ হয়েছে ৳ ১৬,৮০০। গত মাসে ছিল ৳ ১৫,২০০। তাই ৳ ১,৬০০ বেশি।',
    speechText:
        'এ মাসে বাজারে খরচ হয়েছে ষোল হাজার আটশো টাকা। গত মাসের চেয়ে এক হাজার ছয়শো টাকা বেশি।',
    figures: ['৳ ১৬,৮০০'],
  );

  AskAnswer answer;

  /// Thrown by [ask] when set.
  Object? error;

  /// Questions received, in order.
  final List<String> asked = [];

  @override
  Future<AskAnswer> ask(String question) async {
    asked.add(question);
    final e = error;
    if (e != null) throw e;
    return answer;
  }
}

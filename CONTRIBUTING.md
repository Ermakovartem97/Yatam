# Участие в Yatam / Contributing to Yatam

## Как предложить изменение

Для ошибки достаточно описать шаги, ожидаемый и фактический результат. Удали ключи, адреса пользователей и данные студии. Уязвимости сообщай владельцу приватно. Перед крупной доработкой обсуди её в issue.

1. Создай ветку от актуальной `main`. Укажи в pull request, что изменилось, когда и как это проверить. Сохрани авторство, лицензии и уведомления об изменениях. Для стороннего кода укажи источник и условия.
2. Используй Node.js 24. Выполни `npm ci` и `npm test`. Для интерфейса проверь русский и английский языки, клавиатуру и узкий экран. Приложи снимки с вымышленными данными.
3. Для включения оригинального кода в основной проект каждый автор явно подтверждает условия ниже в комментарии к PR. Если права принадлежат работодателю, получи его разрешение. Не присылай код, который не вправе лицензировать на этих условиях.

### Согласие автора · версия 1

> Я вправе предоставить свой оригинальный вклад в этом PR под AGPL-3.0-only. Я сохраняю авторские права и дополнительно предоставляю Artem Ermakov неисключительное, безвозмездное, бессрочное, безотзывное, действующее во всём мире право воспроизводить, изменять, публично показывать, распространять и сублицензировать этот вклад в составе Yatam и его производных версий, включая облачный сервис и коммерческие версии на иных условиях.

Согласие относится только к собственному вкладу автора. Права на чужие компоненты оно не меняет. Сопровождающий проверяет подтверждения всех авторов и происхождение кода до слияния. При изменении авторов или состава вклада нужно обновить подтверждение. Подписание коммита само по себе согласия не заменяет. Для использования программы, форка, сообщения об ошибке или обсуждения согласие не требуется.

## Submitting changes

Report the steps, expected behavior and actual result. Remove credentials and personal or workspace data. Report security issues privately to the maintainer. Discuss major changes in an issue first.

1. Branch from current `main`. Describe and date the changes in the PR and explain how to verify them. Preserve authorship, licenses and modification notices. Identify third-party sources and terms.
2. Use Node.js 24. Run `npm ci` and `npm test`. Check UI changes in English and Russian, with a keyboard and on narrow screens. Use fictional data in screenshots.
3. To merge original code upstream, each author must explicitly confirm the grant below in a PR comment. Obtain employer authorization where needed. Do not submit code you cannot license on these terms.

### Contributor grant · version 1

> I have the right to contribute my original work in this PR under AGPL-3.0-only. I retain copyright and additionally grant Artem Ermakov a non-exclusive, royalty-free, perpetual, irrevocable, worldwide right to reproduce, modify, publicly display, distribute and sublicense this contribution as part of Yatam and its derivatives, including hosted services and commercial versions under other terms.

This grant covers only the author's original contribution. Third-party terms remain unchanged. Before merging, maintainers verify provenance and each author's confirmation. Refresh confirmations when authors or contributions change. A commit sign-off alone is insufficient. No grant is required to use or fork Yatam, report issues or join discussions.

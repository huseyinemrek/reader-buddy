// Chat tab workspace: slide-out history drawer, toolbar, character controls, message log, and composer.
import { useState } from 'react';
import { t } from '../../i18n/index.js';
import { useLocale } from '../../hooks/useLocale.js';
import { Icon } from '../layout/Icon.jsx';
import { CharacterBar } from './CharacterBar.jsx';
import { CharacterStage } from './CharacterStage.jsx';
import { ChatComposer } from './ChatComposer.jsx';
import { ContextPopover } from './ContextPopover.jsx';
import { HistoryDrawer } from './HistoryDrawer.jsx';
import { MessageLog } from './MessageLog.jsx';
import { ModelMenu } from './ModelMenu.jsx';

export function ChatWorkspace({
    opened,
    historyOpen,
    onCloseHistory,
    session,
    modelValue,
    linked,
    activeAccount,
    characterBookId,
    characters,
    selectedCharacter,
    drawableCharacter,
    voice,
    offeredVoices,
    question,
    onChangeQuestion,
    inputRef,
    confirmActiveDelete,
    onToggleConfirmDelete,
    onBeginNew,
    onPickChat,
    onDeleteChat,
    onModelChange,
    onChangeScope,
    onToggleSpoilers,
    onChangeBooks,
    onChangePassage,
    onRefreshPassage,
    onSelectCharacter,
    onToggleSound,
    onChangeStyle,
    onDrawPortrait,
    onChangeVoice,
    onToggleSpeak,
    onShowSource,
    onOpenAccounts,
    onSend,
    onClearQuote
}) {
    useLocale();
    const [modelSelectEl, setModelSelectEl] = useState(null);

    return (
        <section id="ai-work">
            <HistoryDrawer
                open={historyOpen}
                chats={session.chats}
                activeChatId={session.chat?.id || null}
                running={session.running}
                onClose={onCloseHistory}
                onNewChat={onBeginNew}
                onPickChat={onPickChat}
                onDeleteChat={onDeleteChat}
            />

            <div id="ai-main">
                <div className="ai-row ai-toolbar">
                    <label id="ai-model-label" hidden={!modelValue}>
                        <select
                            ref={setModelSelectEl}
                            id="ai-model"
                            data-menu="on"
                            aria-label={t('chat.modelAria')}
                            value={modelValue}
                            disabled={session.running}
                            onChange={onModelChange}
                        >
                            {session.accounts
                                .filter(account => account.linked && account.models?.length)
                                .map(account => (
                                    <optgroup key={account.id} label={account.name}>
                                        {account.models.flatMap(model => {
                                            const levels = model.levels?.length ? model.levels : [''];
                                            return levels.map(level => {
                                                const value = level
                                                    ? `${account.id}/${model.id}/${level}`
                                                    : `${account.id}/${model.id}`;
                                                return (
                                                    <option
                                                        key={value}
                                                        value={value}
                                                        data-provider={account.id}
                                                        data-id={model.id}
                                                        data-think={level}
                                                        data-model={levels.length > 1 ? model.name : undefined}
                                                        data-level={levels.length > 1 ? level : undefined}
                                                    >
                                                        {model.name}
                                                    </option>
                                                );
                                            });
                                        })}
                                    </optgroup>
                                ))}
                        </select>
                        {modelSelectEl && <ModelMenu select={modelSelectEl} />}
                    </label>

                    <ContextPopover
                        options={session.options}
                        books={session.books}
                        currentBook={session.currentBook}
                        passage={session.passage}
                        hasQuote={Boolean(session.quote)}
                        characterMode={Boolean(selectedCharacter)}
                        running={session.running}
                        onChangeScope={onChangeScope}
                        onToggleSpoilers={onToggleSpoilers}
                        onChangeBooks={onChangeBooks}
                        onChangePassage={onChangePassage}
                        onRefreshPassage={onRefreshPassage}
                    />

                    <button
                        type="button"
                        id="ai-delete-active"
                        hidden={!session.chat?.id}
                        disabled={session.running}
                        title={t('chat.deleteChat')}
                        aria-label={t('chat.deleteChat')}
                        onClick={onToggleConfirmDelete}
                    >
                        <Icon name="trash" />
                    </button>
                </div>

                {confirmActiveDelete && session.chat?.id && (
                    <div id="ai-delete-bar" className="ai-delete-bar">
                        <span>{t('chat.deleteConfirmText')}</span>
                        <button
                            type="button"
                            id="ai-delete-confirm"
                            className="danger-btn"
                            onClick={() => onDeleteChat(session.chat.id)}
                        >
                            {t('common.delete')}
                        </button>
                        <button type="button" id="ai-delete-cancel" onClick={onToggleConfirmDelete}>
                            {t('chat.giveUp')}
                        </button>
                    </div>
                )}

                <CharacterBar
                    visible={Boolean(characterBookId || selectedCharacter)}
                    characters={characters.characters}
                    hasWiki={characters.hasWiki}
                    listed={characters.listed}
                    selected={selectedCharacter}
                    soundOn={characters.soundOn}
                    busy={session.running}
                    account={activeAccount}
                    shownStyleFor={characters.shownStyleFor}
                    faceCacheRef={characters.faceCacheRef}
                    ensureFaces={characters.ensureFaces}
                    faceTick={characters.faceTick}
                    onSelect={onSelectCharacter}
                    onToggleSound={onToggleSound}
                />

                {selectedCharacter && (
                    <CharacterStage
                        character={selectedCharacter}
                        drawable={drawableCharacter}
                        visible={opened && session.view === 'chat'}
                        account={activeAccount}
                        activeStyle={characters.activeStyleFor(selectedCharacter, activeAccount)}
                        shownStyleFor={characters.shownStyleFor}
                        isDrawing={characters.isDrawingFor(selectedCharacter, characterBookId)}
                        stageNote={characters.stageNote}
                        faceCacheRef={characters.faceCacheRef}
                        faceTick={characters.faceTick}
                        ensureFaces={characters.ensureFaces}
                        isSpeaking={voice.isSpeaking}
                        getLoudness={voice.getLoudness}
                        offeredVoices={offeredVoices}
                        onChangeStyle={onChangeStyle}
                        onDraw={onDrawPortrait}
                        onChangeVoice={onChangeVoice}
                    />
                )}

                <MessageLog
                    messages={session.messages}
                    streamStore={session.streamStore}
                    accounts={session.accounts}
                    providerId={session.options.provider}
                    linked={linked}
                    running={session.running}
                    currentBook={session.currentBook}
                    character={selectedCharacter}
                    speakingKey={voice.speakingKey}
                    onShowSource={onShowSource}
                    onUndo={session.undoTurn}
                    onToggleSpeak={onToggleSpeak}
                    onSwitchAccount={session.switchAccount}
                    onOpenAccounts={onOpenAccounts}
                    onStarter={onSend}
                />

                <ChatComposer
                    inputRef={inputRef}
                    value={question}
                    onChange={onChangeQuestion}
                    quote={session.quote}
                    onClearQuote={onClearQuote}
                    onSubmit={onSend}
                    disabled={session.running}
                    canSend={Boolean(modelValue && question.trim())}
                    characterMode={Boolean(selectedCharacter)}
                    fullness={session.fullness}
                    onShorten={session.shorten}
                />
            </div>
        </section>
    );
}

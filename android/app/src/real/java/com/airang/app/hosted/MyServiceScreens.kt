package com.airang.app.hosted

import androidx.compose.runtime.*
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import com.airang.app.ui.*
import androidx.activity.compose.LocalActivity

@Composable internal fun FavoriteButton(my: MyServices, id: String, kind: String, busy: Boolean) {
    LaunchedEffect(id) { my.check(id, kind) }
    val selected = my.saved[id]
    PrimaryButton(when (selected) { true -> "찜 해제"; false -> "찜 추가"; null -> "찜 상태 확인" }, {
        if (selected == null) my.check(id, kind) else my.toggle(id, !selected)
    }, enabled = !busy, secondary = true)
}
@Composable internal fun Favorites(my: MyServices, busy: Boolean) {
    Intro(if(my.familyId == null) "내 찜 목록" else "가족이 찜한 장소", if(my.familyId == null) "내가 저장한 놀이·동화·장소예요. 가족 장소 찜은 별도로 볼 수 있어요." else "이 가족의 구성원이 함께 저장하고 해제할 수 있어요.")
    if (my.items?.isEmpty() == true) AText("아직 찜한 콘텐츠가 없어요.")
    my.items.orEmpty().forEach { r ->
        WhiteCard {
            AText(r.getString("title"), 16, true)
            AText(r.getString("description"))
            PrimaryButton("찜 해제", { my.toggle(r.getString("id"), false) }, enabled = !busy, secondary = true)
        }
    }
    if (my.cursor != null) PrimaryButton("찜 더 보기", { my.list(true) }, enabled = !busy)
    PrimaryButton("찜 새로고침", { my.list() }, enabled = !busy, secondary = true)
}

@Composable internal fun Withdraw(vm: HostedAccountModel, busy: Boolean) {
    val activity = checkNotNull(LocalActivity.current)
    val s by vm.state.collectAsState()
    var password by remember { mutableStateOf("") }
    var consent by remember { mutableStateOf(false) }
    Intro("회원 탈퇴", "계정과 개인 기록을 삭제합니다. 가족이 함께 보관하는 기록은 서버의 가족 보관 정책에 따라 처리돼요.")
    if(s.data?.me?.passwordEnabled!=false) AirangField("현재 비밀번호", password, { password = it }, "", singleLine = true, enabled = !busy,
        keyboardType = KeyboardType.Password, transformation = PasswordVisualTransformation())
    ConsentRow("계정 삭제를 요청합니다.", consent, !busy) { consent = it }
    ConfirmWrite("탈퇴 요청", "복구할 수 없는 계정 삭제를 요청할까요?", busy || !consent || (s.data?.me?.passwordEnabled!=false && password.isEmpty())) {
        if(s.data?.me?.passwordEnabled==false) vm.google(activity,"delete") else vm.withdraw(password)
        password = ""
    }
}

@Composable internal fun DeletionStatus(vm: HostedAccountModel, s: AccountUi) {
    val done = s.deletion == "completed"
    Intro(if (done) "계정 삭제 완료" else "계정 삭제 요청 접수", if (done) "서버에서 데이터 정리를 완료했어요." else "서버에서 정리 상태를 확인할 수 있어요.")
    if (s.deletion == "failed") Notice("정리가 지연되고 있어요", "서버에서 재처리한 뒤 상태를 다시 확인해주세요.")
    PrimaryButton("삭제 상태 확인", vm::deletionStatus, enabled = !s.busy, secondary = true)
    if (done) PrimaryButton("로그인으로", vm::finishDeletion, enabled = !s.busy)
    else ConfirmWrite("로그인으로 돌아가기", "이 기기의 접수증을 지우면 삭제 상태를 다시 조회할 수 없어요. 계속할까요?", s.busy, vm::finishDeletion)
}

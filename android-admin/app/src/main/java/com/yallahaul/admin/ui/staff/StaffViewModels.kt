package com.yallahaul.admin.ui.staff

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.viewModelScope
import com.yallahaul.admin.core.data.IdentityRepository
import com.yallahaul.admin.core.data.StaffRepository
import com.yallahaul.admin.core.model.ActivityRow
import com.yallahaul.admin.core.model.CustomRole
import com.yallahaul.admin.core.model.NewStaffRequest
import com.yallahaul.admin.core.model.RoleRequest
import com.yallahaul.admin.core.model.StaffCatalog
import com.yallahaul.admin.core.model.StaffMember
import com.yallahaul.admin.core.model.StaffPatch
import com.yallahaul.admin.core.network.ApiResult
import com.yallahaul.admin.ui.components.LoaderViewModel
import com.yallahaul.admin.ui.components.Paged
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Everything the staff screens show: the people, the custom roles, and the permission catalogue. */
data class StaffData(val staff: List<StaffMember>, val roles: List<CustomRole>, val catalog: StaffCatalog) {
    fun roleName(member: StaffMember): String = roleName(member.roleChoice)
    fun roleName(choice: String): String =
        if (choice.startsWith("custom:")) roles.firstOrNull { "custom:${it.id}" == choice }?.name ?: "Custom role"
        else catalog.builtInRoles.firstOrNull { it.key == choice }?.name ?: choice
    /** The roles someone can be given: built-in ones (the owner role only by the owner), then custom ones. */
    fun roleChoices(actorIsOwner: Boolean): List<Pair<String, String>> =
        catalog.builtInRoles.filter { actorIsOwner || it.key != "SUPER_ADMIN" }.map { it.key to it.name } + roles.map { "custom:${it.id}" to it.name }
}

@HiltViewModel
class StaffViewModel @Inject constructor(private val repo: StaffRepository, identity: IdentityRepository) : StaffViewModelBase(repo, identity) {
    fun add(body: NewStaffRequest, onDone: () -> Unit) = act("${body.name.ifBlank { body.email }} can now sign in", onSuccess = { _: Any -> onDone() }) { repo.add(body) }
}

/** The staff member or role a detail screen is about, from its route ("staff/{id}", "staff/role/{id}"). */
@HiltViewModel
class StaffDetailViewModel @Inject constructor(repo: StaffRepository, identity: IdentityRepository, saved: SavedStateHandle) : StaffViewModelBase(repo, identity) {
    val id: String = checkNotNull(saved["id"])
}

abstract class StaffViewModelBase(repo: StaffRepository, identity: IdentityRepository) : LoaderViewModel<StaffData>(identity) {
    private val delegate = repo
    init { load() }
    override suspend fun fetch(): ApiResult<StaffData> {
        val staff = delegate.list(); if (staff is ApiResult.Failure) return staff
        val roles = delegate.roles(); if (roles is ApiResult.Failure) return roles
        val catalog = delegate.catalog(); if (catalog is ApiResult.Failure) return catalog
        return ApiResult.Success(StaffData((staff as ApiResult.Success).data, (roles as ApiResult.Success).data.roles, (catalog as ApiResult.Success).data))
    }
    fun update(patch: StaffPatch, done: String) = act<Any>(done) { delegate.update(patch) }
    fun remove(member: StaffMember, onDone: () -> Unit) = act("${member.name ?: member.email} was removed", reload = false, onSuccess = { _: Any -> onDone() }) { delegate.remove(member.id) }
    fun signOutEverywhere(member: StaffMember) = act<Any>("${member.name ?: member.email} is signed out everywhere") { delegate.signOutEverywhere(member.id) }
    fun saveRole(body: RoleRequest, onDone: () -> Unit) = act(if (body.id == null) "Role created" else "Role saved", reload = false, onSuccess = { _: Any -> onDone() }) { delegate.saveRole(body) }
    fun deleteRole(role: CustomRole, onDone: () -> Unit) = act("Role deleted", reload = false, onSuccess = { _: Any -> onDone() }) { delegate.deleteRole(role.id) }
}

@HiltViewModel
class ActivityViewModel @Inject constructor(private val repo: StaffRepository) : androidx.lifecycle.ViewModel() {
    private val _page = MutableStateFlow(Paged<ActivityRow>())
    val page: StateFlow<Paged<ActivityRow>> = _page.asStateFlow()
    private val _state = MutableStateFlow<com.yallahaul.admin.ui.components.LoadState<Unit>>(com.yallahaul.admin.ui.components.LoadState.Loading)
    val state = _state.asStateFlow()
    private val _query = MutableStateFlow("")
    val query: StateFlow<String> = _query.asStateFlow()

    init { reload() }

    fun search(text: String) { _query.value = text }
    fun submit() = reload()

    fun reload() {
        viewModelScope.launch {
            _state.value = if (_state.value is com.yallahaul.admin.ui.components.LoadState.Ready) com.yallahaul.admin.ui.components.LoadState.Ready(Unit, refreshing = true) else com.yallahaul.admin.ui.components.LoadState.Loading
            when (val r = repo.activity(0, _query.value)) {
                is ApiResult.Success -> { _page.value = Paged(r.data.rows, page = 1, pages = pages(r.data.total), total = r.data.total); _state.value = com.yallahaul.admin.ui.components.LoadState.Ready(Unit) }
                is ApiResult.Failure -> _state.value = com.yallahaul.admin.ui.components.LoadState.Failed(r.error)
            }
        }
    }

    fun loadMore() {
        val current = _page.value
        if (!current.canLoadMore) return
        _page.value = current.copy(loadingMore = true, moreError = null)
        viewModelScope.launch {
            when (val r = repo.activity(current.rows.size, _query.value)) {
                is ApiResult.Success -> _page.value = current.copy(rows = current.rows + r.data.rows, page = current.page + 1, pages = pages(r.data.total), total = r.data.total, loadingMore = false)
                is ApiResult.Failure -> _page.value = current.copy(loadingMore = false, moreError = r.error.message)
            }
        }
    }

    private fun pages(total: Int) = ((total + 49) / 50).coerceAtLeast(1)
}

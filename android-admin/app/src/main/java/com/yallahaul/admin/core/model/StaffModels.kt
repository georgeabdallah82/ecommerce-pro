package com.yallahaul.admin.core.model

import kotlinx.serialization.Serializable

// Staff & access (the web admin's Users & roles page, app/api/admin/users, roles, activity).

@Serializable
data class StaffMember(
    val id: String,
    val name: String? = null,
    val email: String = "",
    val phone: String? = null,
    val role: String = "SUPPORT",
    val staffRoleId: String? = null,
    val isActive: Boolean = true,
    val createdAt: String? = null,
    val lastLoginAt: String? = null,
    val totpEnabledAt: String? = null,
) {
    /** The value the server takes for the role: a built-in key, or "custom:<id>". */
    val roleChoice get() = staffRoleId?.let { "custom:$it" } ?: role
}

@Serializable data class CustomRole(val id: String, val name: String = "", val description: String = "", val permissions: List<String> = emptyList(), val users: Int = 0)
@Serializable data class RolesResponse(val roles: List<CustomRole> = emptyList())

@Serializable data class PermissionExtra(val permission: String, val label: String = "")
@Serializable data class PermissionArea(val key: String, val label: String = "", val hint: String? = null, val view: String? = null, val manage: String? = null, val extra: List<PermissionExtra> = emptyList()) {
    val all get() = listOfNotNull(view, manage) + extra.map { it.permission }
}
@Serializable data class PermissionSection(val title: String, val areas: List<PermissionArea> = emptyList())
@Serializable data class BuiltInRole(val key: String, val name: String = "", val description: String = "", val permissions: List<String> = emptyList())
@Serializable data class StaffCatalog(val sections: List<PermissionSection> = emptyList(), val builtInRoles: List<BuiltInRole> = emptyList())

@Serializable data class StaffResponse(val user: StaffMember)
@Serializable data class NewStaffRequest(val name: String, val email: String, val phone: String? = null, val password: String, val role: String)
@Serializable
data class StaffPatch(
    val id: String,
    val name: String? = null,
    val email: String? = null,
    val phone: String? = null,
    val role: String? = null,
    val isActive: Boolean? = null,
    val password: String? = null,
    val twoStepOff: Boolean? = null,
)
@Serializable data class IdRequest(val id: String)
@Serializable data class RoleRequest(val id: String? = null, val name: String, val description: String = "", val permissions: List<String>)

@Serializable data class ActivityActor(val id: String = "", val name: String? = null, val email: String = "")
@Serializable data class ActivityRow(val id: String, val createdAt: String = "", val actor: ActivityActor? = null, val action: String = "", val entity: String = "", val entityId: String? = null, val metadataJson: String? = null)
@Serializable data class ActivityPage(val rows: List<ActivityRow> = emptyList(), val total: Int = 0, val skip: Int = 0, val take: Int = 50)

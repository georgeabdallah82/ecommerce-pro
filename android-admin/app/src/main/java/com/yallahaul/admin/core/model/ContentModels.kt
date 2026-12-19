package com.yallahaul.admin.core.model

import kotlinx.serialization.Serializable

// Content and community (the web admin's Reviews, Questions, Online store > Blog / Pages / Redirects, Files,
// Team notices and Team chat).

@Serializable data class ReviewProduct(val id: String = "", val name: String = "", val slug: String = "")
@Serializable data class ReviewUser(val id: String = "", val name: String? = null, val email: String = "")
@Serializable data class ReviewOrder(val id: String = "", val orderNumber: String = "")
@Serializable
data class Review(
    val id: String, val rating: Int = 0, val title: String? = null, val body: String? = null, val authorName: String? = null,
    val photos: List<String> = emptyList(), val approved: Boolean = false, val featured: Boolean = false, val createdAt: String = "",
    val product: ReviewProduct? = null, val user: ReviewUser? = null, val order: ReviewOrder? = null,
) {
    val who: String get() = authorName?.takeIf { it.isNotBlank() } ?: user?.name?.takeIf { it.isNotBlank() } ?: user?.email?.substringBefore('@') ?: "Customer"
}
@Serializable data class ReviewPatch(val id: String, val approved: Boolean? = null, val featured: Boolean? = null, val removePhoto: String? = null)

@Serializable
data class ProductQuestion(
    val id: String, val name: String = "", val phone: String? = null, val question: String = "", val answer: String? = null,
    val answeredAt: String? = null, val published: Boolean = false, val createdAt: String = "", val product: ReviewProduct? = null,
)
@Serializable data class QuestionsResponse(val questions: List<ProductQuestion> = emptyList(), val enabled: Boolean = true)
@Serializable data class QuestionPatch(val id: String, val answer: String? = null, val published: Boolean? = null)

@Serializable
data class BlogPost(
    val id: String, val title: String = "", val handle: String = "", val excerpt: String? = null, val bodyHtml: String? = null,
    val featuredImage: String? = null, val status: String = "DRAFT", val tags: List<String> = emptyList(),
    val seoTitle: String? = null, val seoDescription: String? = null, val publishedAt: String? = null, val updatedAt: String = "",
)
@Serializable
data class StorePage(
    val id: String, val title: String = "", val handle: String = "", val bodyHtml: String? = null, val status: String = "DRAFT",
    val seoTitle: String? = null, val seoDescription: String? = null, val publishedAt: String? = null, val updatedAt: String = "",
)
/** A new or changed page or blog post. Null fields are left out of the JSON, so the server keeps what is there. */
@Serializable
data class ContentBody(
    val id: String? = null, val title: String? = null, val excerpt: String? = null, val bodyHtml: String? = null,
    val status: String? = null, val tags: List<String>? = null, val seoTitle: String? = null, val seoDescription: String? = null,
)

@Serializable data class Redirect(val id: String, val fromPath: String = "", val toPath: String = "", val hits: Int = 0, val createdAt: String = "")
@Serializable data class RedirectBody(val id: String? = null, val fromPath: String, val toPath: String)

@Serializable
data class MediaFile(
    val id: String, val url: String = "", val name: String = "", val alt: String? = null, val mimeType: String? = null,
    val width: Int? = null, val height: Int? = null, val sizeBytes: Int? = null, val createdAt: String = "",
)
@Serializable data class MediaPage(val rows: List<MediaFile> = emptyList(), val total: Int = 0, val skip: Int = 0, val take: Int = 0)
@Serializable data class MediaUsage(val usedIn: List<String> = emptyList())

@Serializable data class TeamNotice(val id: String, val text: String = "", val authorName: String = "", val age: String = "")
@Serializable data class TeamNotices(val notices: List<TeamNotice> = emptyList())
@Serializable data class NewNotice(val text: String, val keep: String, val alert: Boolean)

@Serializable data class ChatMember(val id: String, val name: String = "")
@Serializable
data class ChatChannel(
    val id: String, val kind: String = "team", val title: String = "", val otherUserId: String? = null, val unread: Int = 0,
    val muted: Boolean = false, val lastAt: String? = null, val last: String? = null,
)
@Serializable data class ChatMe(val id: String, val isOwner: Boolean = false)
@Serializable data class ChatHome(val me: ChatMe, val channels: List<ChatChannel> = emptyList(), val staff: List<ChatMember> = emptyList())
@Serializable data class ChatMessage(val id: String, val authorId: String = "", val authorName: String = "", val text: String = "", val at: String = "", val deleted: Boolean = false)
@Serializable data class ChatMessages(val messages: List<ChatMessage> = emptyList())
@Serializable
data class ChatAction(
    val action: String, val channelId: String? = null, val userId: String? = null, val text: String? = null,
    val messageId: String? = null, val muted: Boolean? = null,
)
@Serializable data class ChatSent(val message: ChatMessage? = null, val channelId: String? = null)

// The store's top menu (Admin > Online store > Navigation). One flat list; parentId makes the dropdowns.
@Serializable
data class MenuItem(
    val id: String, val label: String = "", val labelAr: String? = null, val url: String? = null, val type: String = "custom",
    val parentId: String? = null, val resourceId: String? = null, val group: String? = null, val imageUrl: String? = null,
)
@Serializable data class MenuCollection(val id: String, val name: String = "", val slug: String = "")
@Serializable data class MenuLink(val path: String, val label: String = "", val custom: Boolean = false)
@Serializable data class MenuProblem(val id: String, val text: String = "")
@Serializable
data class NavigationState(
    val items: List<MenuItem> = emptyList(), val collections: List<MenuCollection> = emptyList(), val links: List<MenuLink> = emptyList(),
    val problems: List<MenuProblem> = emptyList(), val draft: Boolean = false, val otherChanges: Boolean = false, val grouped: Boolean = true, val maxDepth: Int = 3,
)
@Serializable data class MenuBody(val items: List<MenuItem>)
